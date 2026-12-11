export default function DashboardLoading() {
  return <section className="dashboard-main erp-route-loading" aria-busy="true" aria-label="Loading module">
    <div className="erp-loading-line short" />
    <div className="erp-loading-line title" />
    <div className="erp-loading-cards"><i /><i /><i /></div>
    <div className="erp-loading-table"><i /><i /><i /><i /><i /></div>
  </section>;
}
