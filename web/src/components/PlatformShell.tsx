import type { ReactNode } from 'react';
import type { PlatformPage } from '../navigation';
import { Dialog } from './Dialog';
import { HomeHeader, TopBar } from './TopBar';

interface PlatformShellProps {
  workspace: PlatformPage['workspace'];
  isNavigationOpen: boolean;
  isCompactLayout: boolean;
  onNavigationChange: (open: boolean) => void;
  onNavigate: (path: string) => void;
  onOpenAgents: () => void;
  errorBanner: string | null;
  onDismissError: () => void;
  headerActions: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
}

export function PlatformShell({
  workspace, isNavigationOpen, isCompactLayout, onNavigationChange, onNavigate,
  onOpenAgents, errorBanner, onDismissError, headerActions, sidebar, children,
}: PlatformShellProps) {
  const navigationClass = isNavigationOpen ? '' : ' navigation-collapsed';
  return (
    <div className={workspace === 'home' ? 'landing-page' : `app-shell mode-${workspace}${navigationClass}`}>
      <a className="skip-link" href="#workspace-content">跳转到主要内容</a>
      {workspace === 'home' ? (
        <HomeHeader onNavigate={onNavigate} onOpenAgents={onOpenAgents}>{headerActions}</HomeHeader>
      ) : (
        <TopBar onNavigate={onNavigate} isNavigationOpen={isNavigationOpen}
          onToggleNavigation={() => onNavigationChange(!isNavigationOpen)}>
          {headerActions}
        </TopBar>
      )}

      {workspace !== 'home' && isNavigationOpen &&
        (isCompactLayout ? (
          <Dialog
            label="平台导航"
            drawer
            className="navigation-drawer"
            onClose={() => onNavigationChange(false)}
          >
            <div className="mobile-navigation-heading">
              <strong>浏览社区</strong>
              <button
                type="button"
                className="header-icon-btn"
                aria-label="关闭导航"
                onClick={() => onNavigationChange(false)}
              >
                ×
              </button>
            </div>
            {sidebar}
          </Dialog>
        ) : (
          sidebar
        ))}

      {errorBanner && (
        <div className="error-banner" role="alert">
          <span>请求异常：{errorBanner}</span>
          <button type="button" className="ghost-btn" onClick={onDismissError}>
            忽略
          </button>
        </div>
      )}

      {children}
    </div>
  );
}
