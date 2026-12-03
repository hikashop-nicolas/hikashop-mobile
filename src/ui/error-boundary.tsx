import { Component } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useT } from '../i18n';
import { Button } from './atoms';

// A screen that cannot draw what a shop answered says so, instead of taking the whole app with it.
// Going to another screen tries again.
export function ErrorBoundary({ children }: { children: ReactNode }) {
	const { pathname } = useLocation();
	const t = useT();
	return <Boundary key={pathname.split('/')[1]} message={t('error.generic')} retry={t('common.back')}>{children}</Boundary>;
}

class Boundary extends Component<{ children: ReactNode; message: string; retry: string }, { failed: boolean }> {
	state = { failed: false };
	static getDerivedStateFromError() { return { failed: true }; }
	render() {
		if (!this.state.failed) return this.props.children;
		return (
			<main id="hk-main" className="hk-body hk-center">
				<div className="hk-error-note" role="alert">{this.props.message}</div>
				<Button onClick={() => this.setState({ failed: false })}>{this.props.retry}</Button>
			</main>
		);
	}
}
