import React, { useEffect, useState } from 'react';
import {
  Award,
  Camera,
  Edit3,
  Phone,
  Plus,
  Trash2,
  UserCircle2,
  X,
} from 'lucide-react';
import { createTranslator } from '../i18n';
import { apiRequest } from '../lib/api';
import { compressImageFileToBase64 } from '../lib/imageUtils';
import { AdministrationMember, AuthUser, Language } from '../types';

interface AdministrationTabProps {
  user: AuthUser;
  lang: Language;
}

export const AdministrationTab: React.FC<AdministrationTabProps> = ({ user, lang }) => {
  const t = createTranslator(lang);
  const isStaff = user.role === 'super_owner' || user.role === 'admin';

  const [members, setMembers] = useState<AdministrationMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add / Edit Modal (Owner & Admin only)
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<AdministrationMember | null>(null);
  const [name, setName] = useState('');
  const [designation, setDesignation] = useState('');
  const [qualification, setQualification] = useState('');
  const [phone, setPhone] = useState('');
  const [displayOrder, setDisplayOrder] = useState(1);
  const [photoBase64, setPhotoBase64] = useState('');
  const [saving, setSaving] = useState(false);

  const loadMembers = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ members: AdministrationMember[] }>('/api/administration');
      setMembers(res.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load administration directory');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadMembers();
  }, []);

  const openAdd = () => {
    setEditing(null);
    setName('');
    setDesignation('');
    setQualification('');
    setPhone('');
    setDisplayOrder(members.length + 1);
    setPhotoBase64('');
    setError(null);
    setShowModal(true);
  };

  const openEdit = (m: AdministrationMember) => {
    setEditing(m);
    setName(m.name);
    setDesignation(m.designation);
    setQualification(m.qualification || '');
    setPhone(m.phone || '');
    setDisplayOrder(m.display_order || 1);
    setPhotoBase64(m.photo_base64 || '');
    setError(null);
    setShowModal(true);
  };

  const handlePhotoUpload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToBase64(file, 300, 300, 0.84);
      setPhotoBase64(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      if (editing) {
        await apiRequest(`/api/administration/${editing.id}`, {
          method: 'PUT',
          body: {
            name: name.trim(),
            designation: designation.trim(),
            qualification: qualification.trim(),
            phone: phone.trim(),
            photo_base64: photoBase64,
            display_order: Number(displayOrder) || 0,
          },
        });
        setFeedback(`Updated "${name.trim()}" in School Administration.`);
      } else {
        await apiRequest('/api/administration', {
          method: 'POST',
          body: {
            name: name.trim(),
            designation: designation.trim(),
            qualification: qualification.trim(),
            phone: phone.trim(),
            photo_base64: photoBase64,
            display_order: Number(displayOrder) || 0,
          },
        });
        setFeedback(`Added "${name.trim()}" to School Administration.`);
      }
      setShowModal(false);
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save member');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (m: AdministrationMember) => {
    try {
      await apiRequest(`/api/administration/${m.id}`, { method: 'DELETE' });
      setFeedback(`Removed "${m.name}" from School Administration.`);
      await loadMembers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete member');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {lang === 'or' ? 'ବିଦ୍ୟାଳୟ ପ୍ରଶାସନ ଓ ପରିଚାଳନା ସମିତି' : 'School Administration & Leadership'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'or'
              ? 'L.N.K.S ଉଚ୍ଚ ବିଦ୍ୟାଳୟର ମୁଖ୍ୟ ପ୍ରଶାସକ, ପରିଚାଳନା କମିଟି ଓ ଦାୟିତ୍ୱପ୍ରାପ୍ତ ଶିକ୍ଷକ।'
              : 'Leadership, governing body, and administrative officers of L.N.K.S High School.'}
          </p>
        </div>

        {isStaff && (
          <button
            type="button"
            onClick={openAdd}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'or' ? 'ସଦସ୍ୟ ଯୋଡ଼ନ୍ତୁ' : 'Add Member'}</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm text-emerald-900 flex items-center justify-between gap-3">
          <span>{feedback}</span>
          <button type="button" onClick={() => setFeedback(null)} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {error && !showModal && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
          {t('loading')}
        </div>
      ) : members.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
          {lang === 'or'
            ? 'ଏପର୍ଯ୍ୟନ୍ତ କୌଣସି ପ୍ରଶାସନିକ ସଦସ୍ୟ ଯୋଡ଼ା ଯାଇନାହିଁ।'
            : 'No administration members added yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {members.map((m) => (
            <article
              key={m.id}
              className="rounded-2xl bg-white border border-slate-200 p-5 flex flex-col justify-between gap-4 hover:border-blue-900/30 transition-colors"
            >
              <div className="flex items-start gap-4">
                <div className="w-16 h-16 rounded-2xl overflow-hidden border border-slate-200 bg-blue-50 flex items-center justify-center shrink-0">
                  {m.photo_base64 ? (
                    <img src={m.photo_base64} alt={m.name} className="w-full h-full object-cover" />
                  ) : (
                    <UserCircle2 className="w-9 h-9 text-blue-900/60" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold text-blue-900 uppercase tracking-wide">
                    {m.designation}
                  </p>
                  <h2 className="mt-0.5 font-display text-base font-bold text-slate-900 leading-snug">
                    {m.name}
                  </h2>
                  {m.qualification && (
                    <p className="mt-1 text-xs text-slate-600 inline-flex items-center gap-1">
                      <Award className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                      <span>{m.qualification}</span>
                    </p>
                  )}
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                {m.phone ? (
                  <a
                    href={`tel:${m.phone.replace(/[^0-9+]/g, '')}`}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 hover:underline font-mono-num"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>{m.phone}</span>
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">L.N.K.S Administration</span>
                )}

                {isStaff && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEdit(m)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-blue-50 hover:text-blue-900 cursor-pointer"
                      title={t('edit')}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(m)}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-600 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                      title={t('delete')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* ADD / EDIT ADMINISTRATION MEMBER MODAL (OWNER & ADMIN ONLY) */}
      {isStaff && showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editing ? 'Edit Administration Member' : 'Add Administration Member'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mt-4 rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-sm text-red-800">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="mt-4 space-y-4">
              <div className="flex items-center gap-4">
                <div className="w-16 h-16 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center shrink-0">
                  {photoBase64 ? (
                    <img src={photoBase64} alt="Preview" className="w-full h-full object-cover" />
                  ) : (
                    <UserCircle2 className="w-9 h-9 text-slate-400" />
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <label className="min-h-[38px] px-3 rounded-xl bg-blue-50 text-blue-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-blue-100 cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    <span>Upload Photo</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handlePhotoUpload(e.target.files?.[0] || null)}
                    />
                  </label>
                  {photoBase64 && (
                    <button
                      type="button"
                      onClick={() => setPhotoBase64('')}
                      className="min-h-[38px] px-3 rounded-xl border border-red-200 text-red-700 text-xs font-semibold cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sri Prakash Chandra Panda"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Designation</label>
                <input
                  type="text"
                  required
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  placeholder="e.g. Headmaster / SMC Secretary"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Qualification</label>
                <input
                  type="text"
                  value={qualification}
                  onChange={(e) => setQualification(e.target.value)}
                  placeholder="e.g. M.A., B.Ed."
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="Optional"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm font-mono-num text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Display Order</label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={displayOrder}
                    onChange={(e) => setDisplayOrder(Number(e.target.value))}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm font-mono-num text-slate-900"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-5 rounded-xl bg-blue-900 text-white text-xs font-semibold hover:bg-blue-800 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? t('loading') : t('save')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
