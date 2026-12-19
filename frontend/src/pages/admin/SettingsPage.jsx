import { api } from '../../api.js';
import { useApi } from '../../hooks/useApi.js';

export default function SettingsPage() {
  const { data,error } = useApi(signal => api.settings(signal),[]);
  return <section className="panel">
    <h1>Library rules</h1>
    <p>These values are set in the backend.</p>
    {error && <p>{error.message}</p>}
    <dl className="spec-grid">{data?.readOnly.map(({key,value}) =>
      <div key={key}><dt>{key.replaceAll('_',' ')}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}
