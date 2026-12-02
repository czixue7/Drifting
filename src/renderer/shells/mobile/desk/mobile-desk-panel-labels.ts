import type { MobileLeftPanel, MobileRightPanel } from './mobile-desk-controller';

export const mobileLeftPanelLabels: Record<MobileLeftPanel, string> = {
  nodes: 'leftSidebar.tabs.chapters',
  elements: 'leftSidebar.tabs.elements',
  drift: 'leftSidebar.tabs.drifts',
};

export const mobileRightPanelLabels: Record<MobileRightPanel, string> = {
  review: 'rightSidebar.tabs.review',
  library: 'rightSidebar.tabs.library',
  stats: 'rightSidebar.tabs.stats',
  companion: 'rightSidebar.tabs.companion',
};
