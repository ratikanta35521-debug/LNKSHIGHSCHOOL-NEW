import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  Camera,
  Edit3,
  Plus,
  Trash2,
  Trophy,
  X,
} from 'lucide-react';
import { createTranslator } from '../i18n';
import { apiRequest } from '../lib/api';
import { compressImageFileToBase64 } from '../lib/imageUtils';
import { AuthUser, Language, SchoolAchievement } from '../types';

interface AchievementsTabProps {
  user: AuthUser;
  lang: Language;
}

const ACHIEVEMENT_CATEGORIES = [
  'Academic Toppers',
  'Sports Trophy',
  'Science & Innovation',
  'Cultural Award',
  'School Honour',
];

export const AchievementsTab: React.FC<AchievementsTabProps> = ({ user, lang }) => {
  const t = createTranslator(lang);
  const isStaff = user.role === 'super_owner' || user.role === 'admin';

  const [achievements, setAchievements] = useState<SchoolAchievement[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Add/Edit modal
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<SchoolAchievement | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(ACHIEVEMENT_CATEGORIES[0]);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [description, setDescription] = useState('');
  const [photoBase64, setPhotoBase64] = useState('');
  const [saving, setSaving] = useState(false);

  const loadAchievements = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ achievements: SchoolAchievement[] }>('/api/achievements');
      setAchievements(res.achievements);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load school achievements');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAchievements();
  }, []);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(achievements.map((a) => a.category)));
    return unique;
  }, [achievements]);

  const filtered = useMemo(() => {
    if (selectedCategory === 'all') return achievements;
    return achievements.filter((a) => a.category === selectedCategory);
  }, [achievements, selectedCategory]);

  const openAdd = () => {
    setEditing(null);
    setTitle('');
    setCategory(ACHIEVEMENT_CATEGORIES[0]);
    setYear(String(new Date().getFullYear()));
    setDescription('');
    setPhotoBase64('');
    setError(null);
    setShowModal(true);
  };

  const openEdit = (a: SchoolAchievement) => {
    setEditing(a);
    setTitle(a.title);
    setCategory(a.category);
    setYear(a.year);
    setDescription(a.description);
    setPhotoBase64(a.photo_base64 || '');
    setError(null);
    setShowModal(true);
  };

  const handlePhotoUpload = async (file: File | null) => {
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToBase64(file, 720, 480, 0.82);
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
        await apiRequest(`/api/achievements/${editing.id}`, {
          method: 'PUT',
          body: {
            title: title.trim(),
            category: category.trim(),
            year: year.trim(),
            description: description.trim(),
            photo_base64: photoBase64,
          },
        });
        setFeedback(`Updated achievement "${title.trim()}".`);
      } else {
        await apiRequest('/api/achievements', {
          method: 'POST',
          body: {
            title: title.trim(),
            category: category.trim(),
            year: year.trim(),
            description: description.trim(),
            photo_base64: photoBase64,
          },
        });
        setFeedback(`Published new achievement "${title.trim()}".`);
      }
      setShowModal(false);
      await loadAchievements();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save achievement');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (a: SchoolAchievement) => {
    try {
      await apiRequest(`/api/achievements/${a.id}`, { method: 'DELETE' });
      setFeedback(`Deleted achievement "${a.title}".`);
      await loadAchievements();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {lang === 'or' ? 'ବିଦ୍ୟାଳୟର ଗୌରବ ଓ ସଫଳତା' : 'School Achievements & Awards'}
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'or'
              ? 'ବୋର୍ଡ ପରୀକ୍ଷା ଟପ୍ପର, କ୍ରୀଡ଼ା ଟ୍ରଫି, ବିଜ୍ଞାନ ପ୍ରଦର୍ଶନୀ ଓ ସାଂସ୍କୃତିକ ପୁରସ୍କାର।'
              : 'Celebrating L.N.K.S High School academic toppers, sports trophies, science honours, and cultural awards.'}
          </p>
        </div>

        {isStaff && (
          <button
            type="button"
            onClick={openAdd}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{lang === 'or' ? 'ନୂତନ ସଫଳତା ଯୋଡ଼ନ୍ତୁ' : 'Add Achievement'}</span>
          </button>
        )}
      </div>

      {/* Category Filter Strip */}
      {categories.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSelectedCategory('all')}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
              selectedCategory === 'all'
                ? 'bg-blue-900 border-blue-900 text-white'
                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {lang === 'or' ? 'ସମସ୍ତ ସଫଳତା' : 'All Achievements'}
          </button>
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                selectedCategory === cat
                  ? 'bg-blue-900 border-blue-900 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      )}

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
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-white border border-dashed border-slate-300 p-10 text-center text-sm text-slate-500">
          {lang === 'or' ? 'ଏହି ବିଭାଗରେ କୌଣସି ସଫଳତା ନାହିଁ।' : 'No achievements in this category yet.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filtered.map((a) => (
            <article
              key={a.id}
              className="rounded-2xl bg-white border border-slate-200 overflow-hidden flex flex-col shadow-xs hover:border-blue-900/30 transition-colors"
            >
              {a.photo_base64 ? (
                <div className="relative h-48 sm:h-52 w-full bg-slate-100">
                  <img
                    src={a.photo_base64}
                    alt={a.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute top-3 left-3 flex items-center gap-2">
                    <span className="px-2.5 py-1 rounded-lg bg-blue-950/90 text-amber-300 text-xs font-bold font-mono-num">
                      {a.year}
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-white/95 text-slate-900 text-xs font-semibold">
                      {a.category}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="h-28 bg-blue-950 px-5 flex items-center justify-between text-white">
                  <div className="flex items-center gap-3">
                    <Trophy className="w-8 h-8 text-amber-400" />
                    <div>
                      <p className="text-xs font-semibold text-amber-300">{a.category}</p>
                      <p className="font-mono-num text-sm font-bold">{a.year}</p>
                    </div>
                  </div>
                </div>
              )}

              <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 mb-1.5">
                    <Award className="w-3.5 h-3.5 text-amber-600" />
                    <span className="font-semibold text-blue-900">{a.category}</span>
                    <span>·</span>
                    <Calendar className="w-3.5 h-3.5" />
                    <span className="font-mono-num">{a.year}</span>
                  </div>
                  <h2 className="font-display text-lg font-bold text-slate-900 leading-snug">
                    {a.title}
                  </h2>
                  <p className="mt-2 text-sm text-slate-600 leading-relaxed whitespace-pre-line">
                    {a.description}
                  </p>
                </div>

                {isStaff && (
                  <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(a)}
                      className="min-h-[36px] px-3 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-900 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{t('edit')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(a)}
                      className="min-h-[36px] px-3 rounded-lg border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{t('delete')}</span>
                    </button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {/* ADD / EDIT ACHIEVEMENT MODAL (OWNER & ADMIN ONLY) */}
      {isStaff && showModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShowModal(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {editing ? 'Edit School Achievement' : 'Add School Achievement'}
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
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. State Board Matriculation Topper Award"
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900"
                  >
                    {ACHIEVEMENT_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Year</label>
                  <input
                    type="text"
                    required
                    value={year}
                    onChange={(e) => setYear(e.target.value)}
                    placeholder="2026"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm font-mono-num text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <textarea
                  required
                  rows={4}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Describe the award, winning students, or school milestone..."
                  className="w-full p-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">Achievement Photo</label>
                {photoBase64 && (
                  <img
                    src={photoBase64}
                    alt="Preview"
                    className="w-full h-40 object-cover rounded-xl border border-slate-200"
                  />
                )}
                <div className="flex flex-wrap gap-2">
                  <label className="min-h-[38px] px-3.5 rounded-xl bg-blue-50 text-blue-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-blue-100 cursor-pointer">
                    <Camera className="w-3.5 h-3.5" />
                    <span>{photoBase64 ? 'Change Photo' : 'Upload Photo'}</span>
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
                      Remove Photo
                    </button>
                  )}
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
