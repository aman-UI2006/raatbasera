import React from "react";

export default function Card({ title, subtitle, actions, children, className = "" }) {
  return (
    <section className={`rb-card ${className}`.trim()}>
      {(title || subtitle || actions) && (
        <header className="rb-card-header">
          <div>
            {title && <h2 className="rb-card-title">{title}</h2>}
            {subtitle && <p className="rb-card-subtitle">{subtitle}</p>}
          </div>
          {actions && <div className="rb-row">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}
