import Home from './pages/Home';
import Admin from './pages/Admin';
import { ToastHost } from './components/Toast';

export default function App() {
  const isAdmin = window.location.pathname.replace(/\/+$/, '') === '/admin';
  return (
    <>
      {isAdmin ? <Admin /> : <Home />}
      <ToastHost />
    </>
  );
}
