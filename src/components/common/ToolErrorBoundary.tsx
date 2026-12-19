import React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { translateKey } from '../../lib/i18n';
import { useAppStore } from '../../store/useAppStore';

interface ToolErrorBoundaryProps {
  toolKey: string;
  onResetRoute?: () => void;
  children: React.ReactNode;
}

interface ToolErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ToolErrorBoundary extends React.Component<
  ToolErrorBoundaryProps,
  ToolErrorBoundaryState
> {
  public state: ToolErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  public static getDerivedStateFromError(error: Error): ToolErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error in this tool workspace.',
    };
  }

  public componentDidUpdate(prevProps: ToolErrorBoundaryProps): void {
    if (prevProps.toolKey !== this.props.toolKey && this.state.hasError) {
      this.setState({ hasError: false, message: '' });
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const lang = useAppStore.getState().settings.language ?? 'en';

    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <div className="max-w-md rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm dark:border-rose-900/50 dark:bg-slate-900">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-bold text-slate-900 dark:text-slate-100">
            {translateKey(lang, 'error.title')}
          </h2>
          <p className="mt-2 break-words text-xs text-slate-600 dark:text-slate-400">
            {this.state.message || translateKey(lang, 'error.fallbackMsg')}
          </p>
          <div className="mt-5 flex justify-center gap-2.5">
            <button
              type="button"
              onClick={this.handleRetry}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              {translateKey(lang, 'error.reload')}
            </button>
            {this.props.onResetRoute && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, message: '' });
                  this.props.onResetRoute?.();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Home className="h-3.5 w-3.5" />
                {translateKey(lang, 'error.allTools')}
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
