export default function Loading() {
  return (
    <div className="content" role="status" aria-label="Loading" style={{ paddingTop: 32 }}>
      <div className="skeleton" style={{ height: 40, width: "60%", marginBottom: 16 }} />
      <div className="skeleton" style={{ height: 220 }} />
    </div>
  );
}
