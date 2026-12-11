import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { setI18nLocale } from '../src/renderer/lib/i18n';
import '../src/styles/index.css';
import '../src/styles/materials.css';
import '../src/styles/ui-controls.css';
import '../src/styles/comments-review.css';
import '../src/styles/settings.css';
import '../src/styles/desktop-typography.css';
import '../src/styles/interface-fonts.css';
import '../src/styles/mobile-project-shelf.css';
import '../src/styles/mobile-settings.css';
import '../src/styles/mobile-desk.css';
import { ProjectPickerView } from '../src/renderer/views/ProjectPickerView';
import { MobileDock } from '../src/renderer/shells/mobile/desk/MobileDock';
import { MobilePaperScrollbar } from '../src/renderer/shells/mobile/desk/MobilePaperScrollbar';
import { MobileSettingsView } from '../src/renderer/shells/mobile/standalone/MobileSettingsView';
import { useNotificationStore } from '../src/renderer/store/notification-store';
import { useAuthStore } from '../src/renderer/store/auth';
import { useProjectStore } from '../src/renderer/store/project-store';
import { useDataStore } from '../src/renderer/store/data-store';
import { ChapterEndMenu } from '../src/renderer/components/editor/ChapterEndOrnament';
import { CharSea } from '../src/renderer/components/char-sea/CharSea';
import { FullScreenStatus } from '../src/renderer/app/components/FullScreenStatus';
import { ImmersiveWritingToggle } from '../src/renderer/components/workspaceChrome/ImmersiveWriting';
import { CommentAnchorHighlights } from '../src/renderer/components/editor/CommentAnchorHighlights';
import { EditorScrollMarkers } from '../src/renderer/components/editor/EditorScrollMarkers';
import { ReviewItemCard } from '../src/renderer/features/comments/ReviewItemCard';
import { ElementPanel } from '../src/renderer/components/leftBars/ElementPanel';
import { createPlainCommentDoc, type Comment } from '../src/renderer/domain/comment';
import { MobileProseNameCard } from '../src/renderer/shells/mobile/desk/MobileProseNameCard';
import { DESK_SLIVER_PX, useDeskPan } from '../src/renderer/shells/mobile/desk/useDeskPan';
import { installTouchHold } from '../src/renderer/shells/mobile/desk/mobile-touch-hold';
import { createMobileDeskState, mobileDeskReducer } from '../src/renderer/shells/mobile/desk/mobile-desk-controller';
import { ProjectDashboard } from '../src/renderer/views/ProjectDashboard';
import { WorkspaceNavigationProvider } from '../src/renderer/features/workspace/navigation/WorkspaceNavigationContext';
import type { MobilePaper } from '../src/renderer/shells/mobile/workspace/mobile-workspace-session';

const params = new URLSearchParams(location.search);
const compact = !params.has('desktop');
const touchProject = 'synthetic-touch';
const touchComment: Comment = {
  id: 'touch-note', projectId: touchProject, kind: 'note', targetKind: 'node', targetId: 'touch-chapter',
  targetBlockId: 'touch-block', targetBlockIdsJson: '[]', anchorJson: '{}', authorKind: 'user', authorId: null, authorName: null,
  bodyJson: createPlainCommentDoc('合成批注正文'), status: 'open', priority: null, source: 'manual',
  metadataJson: null, resolvedAt: null, createdAt: '', updatedAt: '',
};
if (params.has('workspace-touch')) {
  useDataStore.setState({ comments: [touchComment], bookElements: [{
    id: 'touch-element', projectId: touchProject, categoryId: null, name: '合成要素',
    summary: params.has('compact-card') ? '窄屏上的预览简介仍可滚动到底部。\n'.repeat(30) : '用来验收预览的要素简介',
    contentJson: '{}', kvJson: '[]', aliases: [],
    groupName: null, portraitAssetId: null, createdAt: '', updatedAt: '',
  }] });
}
document.documentElement.dataset.shellMode = compact ? 'mobile' : 'desktop';
document.documentElement.classList.toggle('dark', params.has('dark'));
setI18nLocale(params.has('german') ? 'de' : 'zh-CN');
if (params.has('cloud-removal')) useAuthStore.setState({ hostedStatus: 'connected' });
if (params.has('project-home')) {
  const projectId = 'synthetic-home';
  const at = '2026-12-01T00:00:00.000Z';
  useProjectStore.getState().setCurrentProject({
    id: projectId, userId: useAuthStore.getState().user.id, name: '灯塔尽头的来信',
    summary: '', kvJson: '[]', storylineTemplateKvJson: '[]', createdAt: at, updatedAt: at,
  });
  useDataStore.setState({ bookNodes: [{
    id: 'chapter-5', projectId, kind: 'chapter', title: '第五章 · 夜潮', summary: '',
    narrativeOrder: null, driftGroupId: null, position: { x: 0, y: 0 }, wordCount: 0,
    createdAt: at, updatedAt: at, bookOrder: 5, writingStatus: 'draft',
  }] });
}

if (params.has('notifications')) {
  const { ingest } = useNotificationStore.getState();
  for (let index = 1; index <= 20; index += 1) {
    ingest({
      id: `synthetic-notice-${index}`,
      title: `测试通知 ${index}`,
      source: 'notice',
      state: 'completed',
      at: Date.now() + index,
    });
  }
}

const papers: MobilePaper[] = Array.from({ length: 12 }, (_, index) => ({
  key: String(index),
  target: { entityType: 'node', id: String(index) },
  scrollTop: 0,
}));

export function DockFixture() {
  const [active, setActive] = useState(papers.at(-1)?.key ?? null);
  const [drawer, setDrawer] = useState<'none' | 'left' | 'right'>('none');
  const [bottom, setBottom] = useState(false);
  const [openPapers, setOpenPapers] = useState(papers);
  return (
    <div className="m-root" data-test-drawer={drawer} data-test-bottom={bottom}>
      <div className="m-paper" style={{ bottom: 0 }}>
        <main className="m-paper__page" style={{ padding: 24 }}>
          <h1>山间来信</h1>
          <p>这是用于验证手机布局的示例稿纸。</p>
        </main>
        <MobileDock
          papers={openPapers}
          activeKey={active}
          homeShown={active === null}
          drawer={drawer}
          leftPanel="nodes"
          rightPanel="companion"
          bottomOpen={bottom}
          onActivate={(paper) => setActive(paper.key)}
          onClose={(paper) => {
            setOpenPapers((current) => current.filter(({ key }) => key !== paper.key));
            if (active === paper.key) setActive(null);
          }}
          onNew={() => setActive(null)}
          onToggleDrawer={(side) => setDrawer((current) => current === side ? 'none' : side)}
          onLift={() => setBottom(true)}
          onLower={() => setBottom(false)}
        />
      </div>
    </div>
  );
}

export function OpenedBook(): ReactNode {
  return <p id="opened-book">{useLocation().pathname}</p>;
}

function ProjectHomeFixture() {
  return (
    <WorkspaceNavigationProvider navigator={{
      projectId: 'synthetic-home', open: () => {}, activate: () => {},
      showProjectHome: () => {}, leaveDeletedTarget: () => {},
    }}>
      <div className="m-root" data-stage="home">
        <div className="m-paper" style={{ bottom: 0 }}><ProjectDashboard /></div>
      </div>
    </WorkspaceNavigationProvider>
  );
}

function PaperScrollbarFixture() {
  const page = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [finished, setFinished] = useState(false);
  const [reviewStarted, setReviewStarted] = useState(false);
  const [chapterInserted, setChapterInserted] = useState(false);
  const [desk, dispatch] = useReducer(mobileDeskReducer, undefined, () => createMobileDeskState());
  const paragraphs = params.has('long') ? 140 : 36;
  return (
    <div className="m-root" data-stage="paper" data-review-started={reviewStarted}
      data-chapter-inserted={chapterInserted} data-immersive={desk.immersive || undefined}>
      <div className="m-paper" style={{ bottom: 0 }}>
        <div ref={page} className="m-paper__page">
          <div ref={scroll} className="editor-scroll" style={{ overflowY: 'auto', flex: 1 }}>
            <article className="page">
              {Array.from({ length: paragraphs }, (_, index) => (
                <p key={index}>第 {index + 1} 段 · 用于验证滚动比例的合成文本</p>
              ))}
              <ChapterEndMenu
                compact
                finished={finished}
                onInsert={() => setChapterInserted(true)}
                onToggleFinished={() => setFinished((value) => !value)}
                reviewState={reviewStarted ? 'running' : 'idle'}
                onReview={() => setReviewStarted(true)}
              />
            </article>
          </div>
          <div className="editor__scrollmap">
            <button
              type="button"
              className="editor__scrollmap-tick editor__scrollmap-tick--c-manual"
              title="合成评论标记"
              style={{ top: '50%' }}
              onClick={() => {
                const scroller = scroll.current;
                if (scroller) scroller.scrollTop = (scroller.scrollHeight - scroller.clientHeight) / 2;
              }}
            />
          </div>
        </div>
        {!desk.immersive && <MobilePaperScrollbar paperRef={page} />}
        {params.has('immersive') && (
          <>
            <div className="m-dock" />
            <div className="m-paper__immersive">
              <ImmersiveWritingToggle immersive={desk.immersive} onToggle={() => dispatch({ type: 'toggle-immersive' })} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function WorkspaceTouchFixture() {
  const [desk, dispatch] = useReducer(mobileDeskReducer, undefined, () => createMobileDeskState());
  const [opened, setOpened] = useState('');
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const pan = useDeskPan({ deskRef: root, paperRef: paper, drawer: desk.drawer, writing: false, dispatch });
  useEffect(() => root.current ? installTouchHold(root.current) : undefined, []);
  return (
    <WorkspaceNavigationProvider navigator={{
      projectId: touchProject, open: ({ id }) => setOpened(id), activate: () => {},
      showProjectHome: () => {}, leaveDeletedTarget: () => {},
    }}>
      <div ref={root} className="m-root" data-drawer={desk.drawer} data-opened={opened}
        style={{ '--m-sliver': `${DESK_SLIVER_PX}px`, '--m-bottom-h': '0px' } as React.CSSProperties}>
        <div className="m-under">
          <div className="m-under__side m-under__side--left" inert={desk.drawer !== 'left'} {...pan.drawerHandlers}>
            <ElementPanel presentation="mobile" />
          </div>
          <div className="m-under__side m-under__side--right" inert={desk.drawer !== 'right'} {...pan.drawerHandlers}>
            <ReviewItemCard comment={touchComment} projectId={touchProject} />
          </div>
        </div>
        <div ref={paper} className="m-paper" {...pan.paperHandlers}>
          <div ref={page} className="m-paper__page">
            <div ref={setScrollEl} className="editor-scroll" style={{ flex: 1, overflowY: 'auto' }}>
              <div className="editor__spread"><article className="page">
                <h1 className="page__title">第十二章 雨夜归来的陌生人</h1>
                <div className="ProseMirror">
                  <p><span className="entity-link" data-target-kind="element" data-target-id="touch-element">正文要素链接</span></p>
                  {Array.from({ length: 35 }, (_, i) => <p key={i}>第 {i + 1} 段合成正文</p>)}
                  <p data-block-id="touch-block">在这里查看批注关联正文。</p>
                  {Array.from({ length: 20 }, (_, i) => <p key={i}>继续阅读第 {i + 1} 段</p>)}
                </div>
              </article></div>
            </div>
            <EditorScrollMarkers scrollEl={scrollEl} projectId={touchProject} targetKind="node" targetId="touch-chapter" />
            <CommentAnchorHighlights scrollEl={scrollEl} projectId={touchProject} targetKind="node" targetId="touch-chapter" />
          </div>
          {desk.drawer !== 'none' && <button type="button" className="m-paper__shield" onClick={() => dispatch({ type: 'close-drawer' })} />}
        </div>
        <MobileProseNameCard paperRef={page} writing={false} onOpen={({ id }) => setOpened(id)} />
      </div>
    </WorkspaceNavigationProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={[params.has('settings') ? '/settings' : '/']}>
    <Routes>
      <Route path="/" element={params.has('paper-scroll') ? <PaperScrollbarFixture />
        : params.has('sea-loading') ? <><CharSea /><FullScreenStatus title="正在打开项目…" loading /></>
        : params.has('workspace-touch') ? <WorkspaceTouchFixture />
        : params.has('project-home') ? <ProjectHomeFixture />
        : params.has('dock') ? <DockFixture /> : <ProjectPickerView compact={compact} />} />
      <Route path="/settings" element={<MobileSettingsView />} />
      <Route path="/project/:id" element={<OpenedBook />} />
    </Routes>
  </MemoryRouter>,
);
