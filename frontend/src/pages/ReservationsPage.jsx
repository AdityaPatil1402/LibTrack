import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { useApi } from '../hooks/useApi.js';

export default function ReservationsPage({ history = false }) {
  const {data, error, reload} = useApi(signal => api.reservations(signal), []);
  const items = data?.requests.filter(r => ['Approved','Pending'].includes(r.status) !== history);
  async function cancel(id) {
    try {
      await api.cancelReservation(id);
      reload();
    } catch (err) { window.alert(err.message); }
  }
  return <section className="page">
    <h1>{history ? 'Reservation history' : 'Reservations'}</h1>
    <Link to={history ? '/reservations' : '/reservation-history'}>{history ? 'Active requests' : 'View history'}</Link>
    {error && <p role="alert">{error.message}</p>}
    {items?.length === 0 && <p>No reservations here.</p>}
    {items?.map(r => <article className="card" key={r.id}>
      <h3><Link to={'/books/'+r.book_id}>{r.title}</Link></h3>
      <p>{r.status === 'Pending' ? 'Queue position '+r.position : r.status}</p>
      {r.status === 'Approved' && <Link className="btn btn-primary btn-auto" to={'/issue/'+r.book_id}>Collect book</Link>}
      {!history && <button className="btn btn-auto" onClick={() => cancel(r.id)}>Cancel request</button>}
    </article>)}
  </section>;
}
