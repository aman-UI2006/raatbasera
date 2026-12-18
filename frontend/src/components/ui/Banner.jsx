import React from "react";

export default function Banner({ tone = "info", title, children, action }) {
  return (
    <div className={`rb-banner rb-banner-${tone}`} role="status">
      <div>
        {title && <div className="rb-banner-title">{title}</div>}
        <div>{children}</div>
      </div>
      {action && <div className="rb-row">{action}</div>}
    </div>
  );
}
