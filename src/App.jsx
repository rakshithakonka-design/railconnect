import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './components/ToastProvider';
import ProtectedRoute from './components/ProtectedRoute';

import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import RegisterPage from './pages/RegisterPage';
import DashboardPage from './pages/DashboardPage';
import AdminDashboardPage from './pages/AdminDashboardPage';
import SearchTrainsPage from './pages/SearchTrainsPage';
import BookTicketPage from './pages/BookTicketPage';
import MyBookingsPage from './pages/MyBookingsPage';
import ConfirmedTicketsPage from './pages/ConfirmedTicketsPage';
import WaitingListPage from './pages/WaitingListPage';
import PriorityRequestsPage from './pages/PriorityRequestsPage';
import CancelTicketPage from './pages/CancelTicketPage';
import AdsVisualizerPage from './pages/AdsVisualizerPage';
import ProfilePage from './pages/ProfilePage';

export default function App() {
  return (
    <AuthProvider>
      <ToastProvider>
      <BrowserRouter>
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />

          {/* Admin Console (RBAC Protected) */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute requireAdmin>
                <AdminDashboardPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Search, Booking & Visualizer Routes */}
          <Route
            path="/search-trains"
            element={
              <ProtectedRoute>
                <SearchTrainsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/dsa-visualizer"
            element={
              <ProtectedRoute requireAdmin showDenied>
                <AdsVisualizerPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/ads-visualizer"
            element={
              <ProtectedRoute requireAdmin showDenied>
                <AdsVisualizerPage />
              </ProtectedRoute>
            }
          />

          {/* Protected Reservation Routes */}
          <Route
            path="/dashboard"
            element={
              <ProtectedRoute>
                <DashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/book-ticket"
            element={
              <ProtectedRoute requirePassenger showDenied>
                <BookTicketPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/my-bookings"
            element={
              <ProtectedRoute>
                <MyBookingsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/confirmed-tickets"
            element={
              <ProtectedRoute>
                <ConfirmedTicketsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/waiting-list"
            element={
              <ProtectedRoute>
                <WaitingListPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/priority-requests"
            element={
              <ProtectedRoute>
                <PriorityRequestsPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/cancel-ticket"
            element={
              <ProtectedRoute>
                <CancelTicketPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/profile"
            element={
              <ProtectedRoute>
                <ProfilePage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      </ToastProvider>
    </AuthProvider>
  );
}
