import { useEffect, useState } from 'react';

export function App() {
  const [status, setStatus] = useState('Checking…');

  useEffect(() => {
    fetch('/api/health')
      .then((response) => setStatus(response.ok ? 'Connected' : 'Database unavailable'))
      .catch(() => setStatus('Server unavailable'));
  }, []);

  return (
    <main>
      <h1>UAT Manager</h1>
      <p>{status}</p>
    </main>
  );
}
