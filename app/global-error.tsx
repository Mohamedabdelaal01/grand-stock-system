"use client";

export default function GlobalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="ar" dir="rtl">
      <body style={{ fontFamily: "system-ui, sans-serif", background: "#FAF7F2", color: "#1C1917", display: "grid", placeItems: "center", minHeight: "100dvh", margin: 0 }}>
        <main style={{ textAlign: "center", padding: 16 }}>
          <h1>حصلت مشكلة في السيستم</h1>
          <p>جرّب تاني بعد شوية. ولو فضلت، كلّم مدير السيستم.</p>
          <button onClick={reset} style={{ marginTop: 12, minHeight: 48, padding: "0 24px", borderRadius: 999, border: 0, background: "#F5851F", color: "#1C1917", fontWeight: 700 }}>
            جرّب تاني
          </button>
        </main>
      </body>
    </html>
  );
}
