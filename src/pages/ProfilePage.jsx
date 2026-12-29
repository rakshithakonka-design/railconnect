import { useState } from 'react';
import { CheckCircle2, Save, User } from 'lucide-react';
import DashboardLayout from '../layouts/DashboardLayout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/ToastProvider';
import { extractErrorMessage } from '../services/api';

export default function ProfilePage() {
  const { user, updateProfile } = useAuth();
  const toast = useToast();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setMessage('');
    if (name.trim().length < 2) {
      setError('Name must be at least 2 characters.');
      return;
    }
    if (!/^[0-9+\-\s]{7,15}$/.test(phone.trim())) {
      setError('Phone number must be 7 to 15 digits.');
      return;
    }

    setSaving(true);
    try {
      await updateProfile({ name: name.trim(), phone: phone.trim() });
      const okMsg = 'Passenger profile updated successfully.';
      setMessage(okMsg);
      toast.success(okMsg, 'Profile Saved');
    } catch (err) {
      const errMsg = extractErrorMessage(err, 'Unable to update profile.');
      setError(errMsg);
      toast.error(errMsg);
    } finally {
      setSaving(false);
    }
  };

  return (
    <DashboardLayout
      title="Passenger Profile"
      subtitle="Manage your personal passenger details and contact information"
    >
      <div className="max-w-xl bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-xs space-y-6">
        <div className="flex items-center gap-4 pb-5 border-b border-slate-100">
          <div className="w-14 h-14 rounded-2xl bg-[#142B4A] text-white flex items-center justify-center shadow-xs">
            <User className="w-6 h-6 text-[#F28C38]" />
          </div>
          <div>
            <h2 className="font-display text-lg font-extrabold text-[#142B4A]">{user?.name}</h2>
            <p className="text-xs text-[#5B6B7F] capitalize mt-0.5">
              {user?.role} Account · {user?.email}
            </p>
          </div>
        </div>

        {message && (
          <div className="p-3.5 text-sm text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div className="p-3.5 text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="prof-email" className="block text-xs font-semibold text-[#5B6B7F] mb-1.5">
              Email Address
            </label>
            <input
              id="prof-email"
              type="email"
              disabled
              value={user?.email || ''}
              className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] text-[#5B6B7F] border border-slate-200 rounded-xl cursor-not-allowed"
            />
          </div>

          <div>
            <label htmlFor="prof-name" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
              Full Name
            </label>
            <input
              id="prof-name"
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white transition-colors"
            />
          </div>

          <div>
            <label htmlFor="prof-phone" className="block text-xs font-semibold text-[#1A2433] mb-1.5">
              Phone Number
            </label>
            <input
              id="prof-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm bg-[#F4F6F9] border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#24476B] focus:bg-white tabular-nums transition-colors"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="rc-btn-sheen inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-[#142B4A] hover:bg-[#0F223B] disabled:opacity-60 rounded-xl transition-colors"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </form>
      </div>
    </DashboardLayout>
  );
}
