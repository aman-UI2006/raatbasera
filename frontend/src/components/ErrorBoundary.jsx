import React from "react";
import Banner from "./ui/Banner.jsx";
import Button from "./ui/Button.jsx";
import Card from "./ui/Card.jsx";

/**
 * Catches unexpected rendering or lazy-chunk loading errors across routes
 * so users always have a graceful recovery path instead of a blank screen.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  handleReload = () => {
    this.setState({ error: null });
    window.location.reload();
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div className="rb-login-wrap">
        <Card
          title="Unable to Render View"
          subtitle="A client error or stale bundle chunk interrupted rendering"
          actions={
            <Button variant="primary" size="sm" onClick={this.handleReload}>
              Reload Application
            </Button>
          }
        >
          <Banner tone="danger" title="Recovery Required">
            {this.state.error?.message || "Unexpected rendering error occurred."}
          </Banner>
        </Card>
      </div>
    );
  }
}
