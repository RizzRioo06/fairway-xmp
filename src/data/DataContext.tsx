/** Shared, explicit target information within each engine's table workspace. */
export default function DataContext({ items }: { items: { label: string; value: string }[] }) {
  return <dl className="db-target-context" aria-label="Current database context">{items.filter(item => item.value).map(item => <div key={item.label}><dt>{item.label}</dt><dd title={item.value}>{item.value}</dd></div>)}</dl>;
}
