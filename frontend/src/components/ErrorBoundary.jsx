import React from "react";
import Banner from "./ui/Banner.jsx";
import Button from "./ui/Button.jsx";
import Card from "./ui/Card.jsx";

const CHUNK_RELOAD_KEY = "rb_chunk_reload_once";

function isChunkLoadError(error) {
  const msg = String(error?.message || error || "").toLowerCase();
  const name = String(error?.name || "").toLowerCase();
  return (
    name === "chunkloaderror" ||
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("importing a module script failed") ||
    msg.includes("loading chunk") ||
    msg.includes("loading css chunk")
  );
}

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
    try {
      sessionStorage.removeItem(CHUNK_RELOAD_KEY);
    } catch {
      // Ignore storage errors
    }
    this.setState({ error: null });
    window.location.reload();
  };

  handleReset = () => {
    this.setState({ error: null });
  };

  render() {
    if (!this.state.error) {
      return this.props.children;
    }

    const chunkError = isChunkLoadError(this.state.error);

    return (
      <div className="rb-login-wrap">
        <Card
          title={chunkError ? "Application Update Available" : "Unable to Render View"}
          subtitle={
            chunkError
              ? "A new frontend deployment replaced cached script chunks"
              : "A client error or stale bundle chunk interrupted rendering"
          }
          actions={
            <div className="rb-row" style={{ gap: "8px" }}>
              <Button variant="primary" size="sm" onClick={this.handleReload}>
                {chunkError ? "Reload Latest Bundle" : "Reload Application"}
              </Button>
              {!chunkError && (
                <Button size="sm" onClick={this.handleReset}>
                  Retry View
                </Button>
              )}
            </div>
          }
        >
          <Banner
            tone={chunkError ? "warning" : "danger"}
            title={chunkError ? "Stale Bundle Chunk Detected" : "Recovery Required"}
          >
            {chunkError
              ? "Click Reload Latest Bundle to fetch the current assets from Amplify."
              : this.state.error?.message || "Unexpected rendering error occurred."}
          </Banner>
        </Card>
      </div>
    );
  }
}
