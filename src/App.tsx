import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import Home from './pages/Home/Home';
import Host from './pages/Host/Host';
import Join from './pages/Join/Join';
import Login from './pages/Login/Login';
import Account from './pages/Account/Account';
import Room from './pages/Room/Room';

export default function App() {
  return (
    <Router>
      <Toaster
        position="top-right"
        toastOptions={{
          style: {
            background: '#0f172a',
            color: '#f8fafc',
            border: '1px solid #1e293b',
            borderRadius: '1rem',
            padding: '12px 16px',
            fontSize: '14px',
          },
        }}
      />
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/host" element={<Host />} />
        <Route path="/join" element={<Join />} />
        <Route path="/login" element={<Login />} />
        <Route path="/account" element={<Account />} />
        <Route path="/room/:id" element={<Room />} />
      </Routes>
    </Router>
  );
}
