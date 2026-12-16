import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'მოულოდნელი შეცდომა ინტერფეისის მუშაობისას.',
    };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    // Keep error handling graceful without crashing the whole tree
    if (error?.message) {
      this.setState({ hasError: true, message: error.message });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <section className="min-h-[360px] flex items-center justify-center px-4 py-12 bg-[#05070D]">
        <div className="max-w-md w-full border border-[#E5533D]/55 bg-[#05070D] p-6 space-y-4">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="w-5 h-5 text-[#E5533D] shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-base font-semibold text-[#E8EEF5] mb-1">
                {this.props.fallbackTitle || 'აპლიკაციის მოდული ვერ ჩაიტვირთა'}
              </h2>
              <p className="text-sm text-[#E8EEF5]/85 leading-relaxed">
                {this.state.message}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#F2A541] text-[#05070D] text-xs font-semibold rounded-sm hover:bg-[#F2A541]/90 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>ხელახლა ცდა</span>
            </button>
          </div>
        </div>
      </section>
    );
  }
}
