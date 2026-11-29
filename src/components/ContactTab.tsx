import React, { useEffect, useState } from 'react';
import {
  Camera,
  Clock,
  Edit3,
  Mail,
  MapPin,
  Phone,
  ShieldCheck,
  Trash2,
  UserCircle2,
  X,
} from 'lucide-react';
import { createTranslator } from '../i18n';
import { apiRequest } from '../lib/api';
import { compressImageFileToBase64 } from '../lib/imageUtils';
import { AuthUser, Language, SchoolContactInfo } from '../types';

interface ContactTabProps {
  user: AuthUser;
  lang: Language;
  logoUrl: string;
}

const DEFAULT_CONTACT: SchoolContactInfo = {
  hm_name: 'Headmaster, L.N.K.S High School',
  hm_title: 'Headmaster (HM)',
  hm_photo: '',
  phone: '6784315008',
  email: 'lnkshighschool2015@gmail.com',
  address: 'L.N.K.S High School Campus, Odisha',
  hours: 'Monday – Saturday · 10:00 AM – 4:00 PM',
};

export const ContactTab: React.FC<ContactTabProps> = ({ user, lang, logoUrl }) => {
  const t = createTranslator(lang);
  const isStaff = user.role === 'super_owner' || user.role === 'admin';

  const [contact, setContact] = useState<SchoolContactInfo>(DEFAULT_CONTACT);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Edit Contact Modal (Owner/Admin only)
  const [showEdit, setShowEdit] = useState(false);
  const [hmName, setHmName] = useState('');
  const [hmTitle, setHmTitle] = useState('');
  const [hmPhoto, setHmPhoto] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [hours, setHours] = useState('');
  const [saving, setSaving] = useState(false);

  const loadContact = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ contact: SchoolContactInfo }>('/api/contact');
      if (res.contact) setContact(res.contact);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load contact details');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadContact();
  }, []);

  const openEditModal = () => {
    setHmName(contact.hm_name);
    setHmTitle(contact.hm_title);
    setHmPhoto(contact.hm_photo || '');
    setPhone(contact.phone);
    setEmail(contact.email);
    setAddress(contact.address);
    setHours(contact.hours);
    setError(null);
    setShowEdit(true);
  };

  const handlePhotoChange = async (file: File | null) => {
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressImageFileToBase64(file, 300, 300, 0.84);
      setHmPhoto(compressed);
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
      const res = await apiRequest<{ contact: SchoolContactInfo }>('/api/contact', {
        method: 'PUT',
        body: {
          hm_name: hmName.trim(),
          hm_title: hmTitle.trim(),
          hm_photo: hmPhoto,
          phone: phone.trim(),
          email: email.trim(),
          address: address.trim(),
          hours: hours.trim(),
        },
      });
      setContact(res.contact);
      setShowEdit(false);
      setFeedback(
        lang === 'or'
          ? 'ପ୍ରଧାନ ଶିକ୍ଷକ ଓ ବିଦ୍ୟାଳୟ ଯୋଗାଯୋଗ ତଥ୍ୟ ସ୍ଥାୟୀ ଭାବେ ଅପଡେଟ୍ ହୋଇଗଲା।'
          : 'Headmaster profile and school contact details saved permanently.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save contact details');
    } finally {
      setSaving(false);
    }
  };

  const sanitizedTel = contact.phone.replace(/[^0-9+]/g, '');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">{t('navContact')}</h1>
          <p className="mt-1 text-sm text-slate-600">
            {lang === 'or'
              ? 'L.N.K.S ଉଚ୍ଚ ବିଦ୍ୟାଳୟ ପ୍ରଧାନ ଶିକ୍ଷକ ଓ ଅଫିସ୍ ଯୋଗାଯୋଗ ବିବରଣୀ।'
              : 'Official Headmaster Office contact details for L.N.K.S High School.'}
          </p>
        </div>

        {isStaff && (
          <button
            type="button"
            onClick={openEditModal}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Edit3 className="w-4 h-4" />
            <span>{lang === 'or' ? 'ଯୋଗାଯୋଗ ତଥ୍ୟ ସମ୍ପାଦନା କରନ୍ତୁ' : 'Edit Contact Details'}</span>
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

      {loading ? (
        <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center text-sm text-slate-500">
          {t('loading')}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Headmaster (HM) Profile Card */}
          <section className="lg:col-span-5 rounded-3xl overflow-hidden bg-white border border-slate-200 shadow-xs">
            <div className="bg-blue-950 px-6 py-6 text-white text-center relative">
              <div className="mx-auto w-28 h-28 rounded-3xl overflow-hidden border-4 border-amber-400/80 bg-white/10 flex items-center justify-center shadow-md">
                {contact.hm_photo ? (
                  <img
                    src={contact.hm_photo}
                    alt={contact.hm_name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <UserCircle2 className="w-16 h-16 text-amber-300" />
                )}
              </div>
              <p className="mt-4 text-xs uppercase tracking-widest font-semibold text-amber-300">
                {contact.hm_title}
              </p>
              <h2 className="mt-1 font-display text-xl font-bold text-white">{contact.hm_name}</h2>
              <p className="mt-1 text-xs text-blue-200">L.N.K.S HIGH SCHOOL</p>
            </div>

            <div className="p-6 space-y-3">
              <a
                href={`tel:${sanitizedTel}`}
                className="w-full min-h-[48px] px-4 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 transition-colors flex items-center justify-center gap-2.5"
              >
                <Phone className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'or' ? 'କଲ୍ କରନ୍ତୁ:' : 'Call Office:'}{' '}
                  <span className="font-mono-num">{contact.phone}</span>
                </span>
              </a>

              <a
                href={`mailto:${contact.email}`}
                className="w-full min-h-[48px] px-4 rounded-xl border border-slate-300 bg-white text-slate-900 text-sm font-semibold hover:bg-slate-50 transition-colors flex items-center justify-center gap-2.5"
              >
                <Mail className="w-4 h-4 text-blue-900 shrink-0" />
                <span className="truncate">{contact.email}</span>
              </a>
            </div>
          </section>

          {/* Direct Contact Channels & Office Info */}
          <section className="lg:col-span-7 space-y-4">
            <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-5">
              <div className="flex items-center gap-3 pb-4 border-b border-slate-100">
                <img
                  src={logoUrl}
                  alt="L.N.K.S High School Crest"
                  referrerPolicy="no-referrer"
                  className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                />
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    {lang === 'or' ? 'ବିଦ୍ୟାଳୟ କାର୍ଯ୍ୟାଳୟ ଯୋଗାଯୋଗ' : 'School Office & Helpdesk'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {lang === 'or'
                      ? 'ନବମ ଓ ଦଶମ ଶ୍ରେଣୀ ଛାତ୍ରଛାତ୍ରୀ ଓ ଅଭିଭାବକଙ୍କ ପାଇଁ'
                      : 'Direct line for Class 9 & Class 10 students and parents'}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
                    <Phone className="w-4 h-4" />
                    <span>{lang === 'or' ? 'ଫୋନ୍ ନମ୍ବର' : 'Official Phone Number'}</span>
                  </div>
                  <p className="mt-2 font-mono-num text-lg font-bold text-slate-900">{contact.phone}</p>
                  <a
                    href={`tel:${sanitizedTel}`}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 hover:underline"
                  >
                    <span>{lang === 'or' ? 'ଏବେ କଲ୍ କରନ୍ତୁ' : 'Tap to Call'}</span>
                  </a>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
                    <Mail className="w-4 h-4" />
                    <span>{lang === 'or' ? 'ଇମେଲ୍ ଠିକଣା' : 'Official Email'}</span>
                  </div>
                  <p className="mt-2 text-sm font-bold text-slate-900 break-all">{contact.email}</p>
                  <a
                    href={`mailto:${contact.email}`}
                    className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-blue-900 hover:underline"
                  >
                    <span>{lang === 'or' ? 'ଇମେଲ୍ ପଠାନ୍ତୁ' : 'Send an Email'}</span>
                  </a>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
                    <MapPin className="w-4 h-4" />
                    <span>{lang === 'or' ? 'ବିଦ୍ୟାଳୟ ଠିକଣା' : 'Campus Address'}</span>
                  </div>
                  <p className="mt-2 text-sm font-medium text-slate-800 leading-relaxed">
                    {contact.address}
                  </p>
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-blue-900">
                    <Clock className="w-4 h-4" />
                    <span>{lang === 'or' ? 'କାର୍ଯ୍ୟାଳୟ ସମୟ' : 'Office Hours'}</span>
                  </div>
                  <p className="mt-2 text-sm font-medium text-slate-800">{contact.hours}</p>
                </div>
              </div>

              <div className="rounded-xl bg-blue-50/70 border border-blue-200/80 px-4 py-3 flex items-start gap-2.5 text-xs text-blue-950">
                <ShieldCheck className="w-4 h-4 text-blue-900 shrink-0 mt-0.5" />
                <span>
                  {lang === 'or'
                    ? 'ପରୀକ୍ଷା ଫର୍ମ ପୂରଣ, ଟିସି (TC), ପରିଚୟ ପତ୍ର କିମ୍ବା ଅନ୍ୟାନ୍ୟ ଜରୁରୀ ସୂଚନା ପାଇଁ ବିଦ୍ୟାଳୟ ସମୟରେ ଯୋଗାଯୋଗ କରନ୍ତୁ।'
                    : 'For Board Exam forms, Transfer Certificates, Marksheet corrections, or admissions, please contact the Headmaster Office during working hours.'}
                </span>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* EDIT CONTACT MODAL (STRICTLY OWNER & ADMIN ONLY) */}
      {isStaff && showEdit && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
          onClick={() => setShowEdit(false)}
        >
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-4 border-b border-slate-100">
              <h3 className="font-display text-lg font-bold text-slate-900">
                {lang === 'or' ? 'ପ୍ରଧାନ ଶିକ୍ଷକ ଓ ଯୋଗାଯୋଗ ସମ୍ପାଦନା' : 'Edit Headmaster & Contact Details'}
              </h3>
              <button
                type="button"
                onClick={() => setShowEdit(false)}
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
              {/* HM Photo Upload */}
              <div className="flex items-center gap-4">
                <div className="w-20 h-20 rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 flex items-center justify-center shrink-0">
                  {hmPhoto ? (
                    <img src={hmPhoto} alt="HM Preview" className="w-full h-full object-cover" />
                  ) : (
                    <UserCircle2 className="w-10 h-10 text-slate-400" />
                  )}
                </div>
                <div className="space-y-2 flex-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Headmaster (HM) Photo
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="min-h-[38px] px-3 rounded-xl bg-blue-50 text-blue-900 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-blue-100 cursor-pointer">
                      <Camera className="w-3.5 h-3.5" />
                      <span>Upload Photo</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => handlePhotoChange(e.target.files?.[0] || null)}
                      />
                    </label>
                    {hmPhoto && (
                      <button
                        type="button"
                        onClick={() => setHmPhoto('')}
                        className="min-h-[38px] px-3 rounded-xl border border-red-200 text-red-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Headmaster Name
                  </label>
                  <input
                    type="text"
                    required
                    value={hmName}
                    onChange={(e) => setHmName(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Designation / Title
                  </label>
                  <input
                    type="text"
                    required
                    value={hmTitle}
                    onChange={(e) => setHmTitle(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="6784315008"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm font-mono-num text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="lnkshighschool2015@gmail.com"
                    className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  School Address
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Office Working Hours
                </label>
                <input
                  type="text"
                  value={hours}
                  onChange={(e) => setHours(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-300 text-sm text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowEdit(false)}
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
