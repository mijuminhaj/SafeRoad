export const types = {
  ACCIDENT: { label: 'Accident', color: '#ef333e' },
  HAZARD: { label: 'Road hazard', color: '#ff901f' },
};

export function filterReports(reports, filter) {
  return filter === 'ALL' ? reports : reports.filter(report => report.reportType === filter);
}

export function incidentDetails(report) {
  const severity = report.severity ? ' · Severity: ' + report.severity : '';
  return types[report.reportType].label + ' · ' + report.incidentDate + ' ' + report.incidentTime + severity;
}

export function showIncidents({ map, Marker, Popup }, reports) {
  const markers = new Map();
  for (const report of reports) {
    const text = report.category + '\n' + incidentDetails(report);
    const popup = new Popup({ className: 'incident-popup' }).setText(text);
    const marker = new Marker({ color: types[report.reportType].color })
      .setLngLat(report.position).setPopup(popup).addTo(map);
    marker.getElement().setAttribute('aria-label', text);
    markers.set(report.reportId, marker);
  }
  return {
    select(report) {
      for (const marker of markers.values()) marker.getPopup().remove();
      map.flyTo({ center: report.position, zoom: 16 });
      markers.get(report.reportId).togglePopup();
    },
    remove() {
      for (const marker of markers.values()) marker.remove();
    },
  };
}
