import axios from 'axios';

// In-memory Bearer token (never persisted to localStorage or sessionStorage)
let authToken = null;

export function setAuthToken(token) {
  authToken = token || null;
}

export function getAuthToken() {
  return authToken;
}

const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
    'X-Requested-With': 'XMLHttpRequest',
  },
});

api.interceptors.request.use((config) => {
  if (authToken) {
    config.headers.Authorization = `Bearer ${authToken}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    const url = error?.config?.url || '';
    const isAuthProbeOrSubmit =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/me');

    if (status === 401 && !isAuthProbeOrSubmit && typeof window !== 'undefined') {
      authToken = null;
      window.dispatchEvent(new CustomEvent('railconnect:session-expired'));
    }
    return Promise.reject(error);
  }
);

export function extractErrorMessage(err, fallback = 'An unexpected error occurred.') {
  return (
    err?.response?.data?.error ||
    err?.response?.data?.message ||
    err?.message ||
    fallback
  );
}

// Public Homepage Overview
export const publicAPI = {
  overview: () => api.get('/public/overview'),
  stats: () => api.get('/dashboard/public-stats'),
};

// Auth
export const authAPI = {
  register: (payload) => api.post('/auth/register', payload),
  login: (payload) => api.post('/auth/login', payload),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
  updateProfile: (payload) => api.put('/auth/me', payload),
};

// Trains, Stations & Route Linked List
export const trainAPI = {
  list: (date = '') => api.get('/trains', { params: date ? { date } : {} }),
  stations: (q = '') => api.get('/trains/stations', { params: { q } }),
  search: (source = '', destination = '', date = '') =>
    api.get('/trains/search', { params: { source, destination, ...(date ? { date } : {}) } }),
  getById: (id, date = '') => api.get(`/trains/${id}`, { params: date ? { date } : {} }),
  getSeats: (id, params = {}) => api.get(`/trains/${id}/seats`, { params }),
  getRoute: (id) => api.get(`/trains/${id}/route`),
  addStation: (id, payload) => api.post(`/trains/${id}/route/stations`, payload),
  updateStation: (id, stationId, payload) =>
    api.put(`/trains/${id}/route/stations/${encodeURIComponent(stationId)}`, payload),
  deleteStation: (id, stationId) =>
    api.delete(`/trains/${id}/route/stations/${encodeURIComponent(stationId)}`),
};

// Admin Management & Analytics
export const adminAPI = {
  analytics: () => api.get('/admin/analytics'),
  users: () => api.get('/admin/users'),
  activity: (params = {}) => api.get('/admin/activity', { params }),
  bookings: (params = {}) => api.get('/admin/bookings', { params }),
  createTrain: (payload) => api.post('/admin/trains', payload),
  updateTrain: (id, payload) => api.put(`/admin/trains/${id}`, payload),
  cancelTrainService: (id, reason = 'Operational service cancellation') =>
    api.post(`/admin/trains/${id}/cancel-service`, { reason }),
  deleteTrain: (id) => api.delete(`/admin/trains/${id}`),
  updatePriority: (id, payload) => api.put(`/priority/${id}/priority`, payload),
  decidePriority: (id, decision) => api.post(`/priority/${id}/decision`, { decision }),
};

// Bookings & Cancellation
export const bookingAPI = {
  create: (payload) => api.post('/bookings', payload),
  list: (params = {}) => api.get('/bookings', { params }),
  getByPnr: (pnr) => api.get(`/bookings/${encodeURIComponent(pnr)}`),
  cancel: (pnr) => api.post('/bookings/cancel', { pnr }),
  cancelGroup: (groupPnr) => api.post('/bookings/cancel-group', { group_pnr: groupPnr }),
};

// Server-Verified Payments
export const paymentAPI = {
  config: () => api.get('/payments/config'),
  createOrder: (payload) => api.post('/payments/create-order', payload),
  verify: (payload) => api.post('/payments/verify', payload),
};

// Waiting List (live anonymized queue status with segment & departure cutoff tracking)
export const waitingAPI = {
  listAll: (params = {}) => api.get('/waiting-list', { params }),
  byTrain: (trainId, params = {}) => api.get(`/waiting-list/${trainId}`, { params }),
};

// Priority Requests (Binary Max-Heap linked to eligible RAC/Waiting reservations)
export const priorityAPI = {
  list: () => api.get('/priority'),
  create: (payload) => api.post('/priority', payload),
  processNext: () => api.post('/priority/process'),
  updatePriority: (id, payload) => api.put(`/priority/${id}/priority`, payload),
  decide: (id, decision) => api.post(`/priority/${id}/decision`, { decision }),
};

// Passenger Dashboard & Stats
export const dashboardAPI = {
  publicStats: () => api.get('/dashboard/public-stats'),
  stats: () => api.get('/dashboard/stats'),
  recentBookings: () => api.get('/dashboard/recent-bookings'),
};

// RailRescue — Weighted Graph + Dijkstra Alternative Journeys
export const railRescueAPI = {
  search: (params = {}) => api.get('/railrescue/search', { params }),
  book: (payload) => api.post('/railrescue/book', payload),
};

// DSA Visualizer (strictly live C++17 data structures backed by MongoDB)
export const visualizerAPI = {
  routeList: (trainId) =>
    api.get('/visualizer/route-list', { params: trainId ? { train_id: trainId } : {} }),
  linkedList: (trainId) =>
    api.get('/visualizer/route-list', { params: trainId ? { train_id: trainId } : {} }),
  confirmedList: (trainId) =>
    api.get('/visualizer/confirmed-list', { params: trainId ? { train_id: trainId } : {} }),
  racQueue: (trainId) =>
    api.get('/visualizer/rac-queue', { params: trainId ? { train_id: trainId } : {} }),
  queue: (trainId) =>
    api.get('/visualizer/queue', { params: trainId ? { train_id: trainId } : {} }),
  priorityQueue: () => api.get('/visualizer/priority-queue'),
  hashMap: () => api.get('/visualizer/hash-map'),
  railRescueGraph: (params = {}) =>
    api.get('/visualizer/rail-rescue-graph', { params }),
};

// Notifications (persistent, scoped to authenticated user)
export const notificationAPI = {
  list: () => api.get('/notifications'),
  markRead: (id) => api.post(`/notifications/${id}/read`),
};

// Database Status (honest runtime reporting)
export const dbAPI = {
  status: () => api.get('/db/status'),
};

export default api;
