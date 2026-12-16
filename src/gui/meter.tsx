/** A small labelled meter used by the stats views. */
import type { JSX } from "solid-js"

function barColor(percent: number | null): string {
  if (percent === null) return "rgba(127,127,127,0.5)"
  if (percent >= 90) return "#ef4444"
  if (percent >= 70) return "#f59e0b"
  return "#22c55e"
}

export function Meter(props: { label: string; percent: number | null; detail?: string }): JSX.Element {
  const width = () => (props.percent === null ? 0 : Math.min(100, Math.max(0, props.percent)))
  return (
    <div
      style={{
        display: "grid",
        "grid-template-columns": "62px minmax(80px, 1fr) auto",
        gap: "8px",
        "align-items": "center",
        "font-size": "12px",
        "line-height": "16px",
      }}
    >
      <span style={{ opacity: 0.65 }}>{props.label}</span>
      <div
        style={{
          height: "6px",
          "border-radius": "3px",
          background: "rgba(127,127,127,0.22)",
          overflow: "hidden",
        }}
      >
        <div
          style={{
            width: `${width()}%`,
            height: "100%",
            "border-radius": "3px",
            background: barColor(props.percent),
            transition: "width 400ms ease",
          }}
        />
      </div>
      <span
        style={{
          "font-variant-numeric": "tabular-nums",
          "text-align": "right",
          "white-space": "nowrap",
        }}
      >
        {props.percent === null ? "n/a" : `${props.percent.toFixed(0)}%`}
        {props.detail ? <span style={{ opacity: 0.5 }}> {props.detail}</span> : null}
      </span>
    </div>
  )
}
