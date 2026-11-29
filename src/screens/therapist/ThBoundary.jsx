// Error boundary so one bad record never blanks the whole therapist screen.
import { Component } from 'react';

export default class ThBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { failed: false };
  }
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(err) {
    console.error('Therapist screen error', err);
  }
  render() {
    if (this.state.failed) {
      return (
        <div className="th-alert th-alert--error" role="alert">
          This part could not be shown.{' '}
          <button type="button" className="th-link" onClick={() => this.setState({ failed: false })}>
            Try again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
