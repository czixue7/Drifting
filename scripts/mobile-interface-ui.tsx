import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { setI18nLocale } from '../src/renderer/lib/i18n';
import '../src/styles/index.css';
import '../src/styles/materials.css';
import '../src/styles/ui-controls.css';
import '../src/styles/settings.css';
import '../src/styles/desktop-typography.css';
import '../src/styles/interface-fonts.css';
import '../src/styles/mobile-project-shelf.css';
import '../src/styles/mobile-desk.css';
import { ProjectPickerView } from '../src/renderer/views/ProjectPickerView';
import { MobileDock } from '../src/renderer/shells/mobile/desk/MobileDock';
import { MobileSettingsView } from '../src/renderer/shells/mobile/standalone/MobileSettingsView';
import { useNotificationStore } from '../src/renderer/store/notification-store';
import { useAuthStore } from '../src/renderer/store/auth';
import type { MobilePaper } from '../src/renderer/shells/mobile/workspace/mobile-workspace-session';

const params = new URLSearchParams(location.search);
const compact = !params.has('desktop');
document.documentElement.dataset.shellMode = compact ? 'mobile' : 'desktop';
document.documentElement.classList.toggle('dark', params.has('dark'));
setI18nLocale(params.has('german') ? 'de' : 'zh-CN');
if (params.has('cloud-removal')) useAuthStore.setState({ hostedStatus: 'connected' });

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

createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={[params.has('settings') ? '/settings' : '/']}>
    <Routes>
      <Route path="/" element={params.has('dock') ? <DockFixture /> : <ProjectPickerView compact={compact} />} />
      <Route path="/settings" element={<MobileSettingsView />} />
      <Route path="/project/:id" element={<OpenedBook />} />
    </Routes>
  </MemoryRouter>,
);
