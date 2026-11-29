import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  Lock,
  LogIn,
  RefreshCw,
  ShieldCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { ASSETS } from '../constants';
import { createTranslator } from '../i18n';
import { apiRequest, saveCachedUserProfile, setAuthToken } from '../lib/api';
import { captureVideoFrameToBase64, compressImageFileToBase64 } from '../lib/imageUtils';
import { AuthUser, Language } from '../types';
import { PWAInstallButton } from './PWAInstallButton';

interface AuthGateProps {
  lang: Language;
  logoUrl: string;
  onToggleLang: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ lang, logoUrl, onToggleLang, onAuthenticated }) => {
  const t = createTranslator(lang);
  const [portalTab, setPortalTab] = useState<'student' | 'staff'>('student');
  const [studentMode, setStudentMode] = useState<'login' | 'register'>('login');
  const [staffMode, setStaffMode] = useState<'login' | 'register'>('login');

  // Student Login state (supports Mobile+Password OR Roll No+Class+Password)
  const [studentLoginBy, setStudentLoginBy] = useState<'mobile' | 'roll'>('mobile');
  const [studentMobile, setStudentMobile] = useState('');
  const [studentLoginClass, setStudentLoginClass] = useState<'Class 9' | 'Class 10'>('Class 10');
  const [studentLoginRoll, setStudentLoginRoll] = useState('');
  const [studentPassword, setStudentPassword] = useState('');

  // Student Registration state (Class 9 & Class 10 strictly + required photo)
  const [regName, setRegName] = useState('');
  const [regGender, setRegGender] = useState<'Boy' | 'Girl'>('Boy');
  const [regClass, setRegClass] = useState<'Class 9' | 'Class 10'>('Class 10');
  const [regRoll, setRegRoll] = useState('');
  const [regMobile, setRegMobile] = useState('');
  const [regAddress, setRegAddress] = useState('');
  const [regPhoto, setRegPhoto] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');

  // Live Camera state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // Staff (Owner / Admin) Login state
  const [staffId, setStaffId] = useState('');
  const [staffPassword, setStaffPassword] = useState('');

  // Staff (Owner / Admin) Registration state
  const [staffRegRole, setStaffRegRole] = useState<'super_owner' | 'admin'>('admin');
  const [staffRegName, setStaffRegName] = useState('');
  const [staffRegMobile, setStaffRegMobile] = useState('');
  const [staffRegPassword, setStaffRegPassword] = useState('');
  const [staffVerifyPassword, setStaffVerifyPassword] = useState('');

  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (cameraOpen && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [cameraOpen]);

  const startLiveCamera = async () => {
    setCameraError(null);
    setError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        lang === 'or'
          ? 'ଏହି ବ୍ରାଉଜରରେ ଲାଇଭ୍ କ୍ୟାମେରା ଉପଲବ୍ଧ ନାହିଁ। ଦୟାକରି ଗ୍ୟାଲେରୀରୁ ଫଟୋ ଅପଲୋଡ୍ କରନ୍ତୁ।'
          : 'Live camera is not available in this browser. Please use Gallery Upload below.'
      );
      return;
    }
    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOpen(true);
    } catch {
      setCameraError(
        lang === 'or'
          ? 'କ୍ୟାମେରା ଅନୁମତି ମିଳିଲା ନାହିଁ। ଦୟାକରି କ୍ୟାମେରା ଅନୁମତି ଦିଅନ୍ତୁ କିମ୍ବା ଗ୍ୟାଲେରୀରୁ ଫଟୋ ବାଛନ୍ତୁ।'
          : 'Camera access was denied or unavailable. Allow camera permission or upload from Gallery.'
      );
    }
  };

  const handleCaptureSelfie = () => {
    if (!videoRef.current) return;
    try {
      const dataUrl = captureVideoFrameToBase64(videoRef.current, 250, 0.82);
      setRegPhoto(dataUrl);
      stopCamera();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Could not capture photo');
    }
  };

  const handleGalleryPhotoSelect = async (file: File | null) => {
    if (!file) return;
    setCameraError(null);
    setError(null);
    stopCamera();
    try {
      const compressed = await compressImageFileToBase64(file, 250, 250, 0.82);
      setRegPhoto(compressed);
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Could not compress image');
    }
  };

  const finishAuth = (token: string, user: AuthUser) => {
    stopCamera();
    setAuthToken(token);
    saveCachedUserProfile(user);
    onAuthenticated(user);
  };

  const handleStudentLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const body =
        studentLoginBy === 'roll'
          ? {
              class_name: studentLoginClass,
              roll_no: studentLoginRoll.trim(),
              password: studentPassword,
            }
          : {
              mobile: studentMobile.trim(),
              password: studentPassword,
            };
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/student/login', {
        method: 'POST',
        body,
        skipUnauthorizedHandler: true,
      });
      finishAuth(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleStudentRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!regPhoto) {
      setError(
        lang === 'or'
          ? 'ପଞ୍ଜୀକରଣ ପାଇଁ ଛାତ୍ର/ଛାତ୍ରୀଙ୍କ ଫଟୋ ବାଧ୍ୟତାମୂଳକ। ଦୟାକରି କ୍ୟାମେରାରେ ଫଟୋ ଉଠାନ୍ତୁ କିମ୍ବା ଗ୍ୟାଲେରୀରୁ ବାଛନ୍ତୁ।'
          : 'Student photo is required. Please capture a live camera photo or upload one from your gallery.'
      );
      return;
    }
    if (regPassword !== regConfirm) {
      setError(lang === 'or' ? 'ପାସୱାର୍ଡ ଦୁଇଟି ସମାନ ନୁହେଁ।' : 'Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/student/register', {
        method: 'POST',
        body: {
          full_name: regName.trim(),
          gender: regGender,
          class_name: regClass,
          class_level: regClass === 'Class 9' ? 9 : 10,
          roll_number: regRoll.trim(),
          mobile: regMobile.trim(),
          address: regAddress.trim(),
          photo_base64: regPhoto,
          password: regPassword,
        },
        skipUnauthorizedHandler: true,
      });
      finishAuth(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleStaffLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/staff/login', {
        method: 'POST',
        body: { identifier: staffId.trim(), password: staffPassword },
        skipUnauthorizedHandler: true,
      });
      finishAuth(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setLoading(false);
    }
  };

  const handleStaffRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/staff/register', {
        method: 'POST',
        body: {
          role: staffRegRole,
          full_name: staffRegName.trim(),
          mobile: staffRegMobile.trim(),
          password: staffRegPassword,
          verification_password: staffVerifyPassword.trim(),
        },
        skipUnauthorizedHandler: true,
      });
      finishAuth(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Compact Top Utility Strip */}
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={logoUrl}
              alt="L.N.K.S High School Crest"
              referrerPolicy="no-referrer"
              className="w-10 h-10 rounded-xl object-cover border border-slate-200 shrink-0"
            />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-blue-950 truncate">
              {t('schoolName')}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton label={t('installApp')} compact />
            <button
              type="button"
              onClick={onToggleLang}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Globe className="w-4 h-4 text-blue-900 shrink-0" />
              <span>{lang === 'en' ? 'ଓଡ଼ିଆ' : 'English'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Content */}
      <main className="flex-1 mx-auto w-full max-w-7xl px-4 sm:px-6 lg:px-8 py-6 lg:py-10 flex items-center">
        <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Institutional Hero Panel */}
          <section className="lg:col-span-6 flex flex-col justify-between rounded-3xl overflow-hidden bg-blue-950 text-white border border-blue-900/40 relative">
            <div className="relative h-56 sm:h-72 lg:h-full min-h-[260px] w-full">
              <img
                src={ASSETS.campusHero}
                alt="L.N.K.S High School Campus"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-blue-950 via-blue-950/65 to-blue-950/20" />
              <div className="absolute inset-0 p-6 sm:p-8 lg:p-10 flex flex-col justify-end">
                <p className="text-xs font-medium text-amber-300 tracking-wide">
                  {t('academicSession')} · {t('class9')} &amp; {t('class10')}
                </p>
                <h1 className="mt-2 font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white [text-wrap:balance]">
                  {t('schoolName')}
                </h1>
                <p className="mt-2 text-sm sm:text-base text-slate-200 max-w-lg leading-relaxed">
                  {t('schoolOdiaSub')}
                </p>
                <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-3 gap-4 text-left">
                  <div>
                    <p className="font-mono-num text-lg sm:text-xl font-semibold text-white">9 &amp; 10</p>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {lang === 'or' ? 'ଶ୍ରେଣୀ କେନ୍ଦ୍ରିତ' : 'Dedicated Classes'}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono-num text-lg sm:text-xl font-semibold text-white">8</p>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {lang === 'or' ? 'ବୋର୍ଡ ବିଷୟ' : 'Board Subjects'}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono-num text-lg sm:text-xl font-semibold text-white">3-Tier</p>
                    <p className="text-xs text-slate-300 mt-0.5">
                      {lang === 'or' ? 'ସୁରକ୍ଷିତ ପ୍ରବେଶ' : 'Role Access'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* Right Authentication Gate Card */}
          <section className="lg:col-span-6 bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 flex flex-col justify-center">
            {/* Primary Portal Role Tabs */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={portalTab === 'student'}
                onClick={() => {
                  setPortalTab('student');
                  setError(null);
                }}
                className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  portalTab === 'student'
                    ? 'bg-white text-blue-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('studentPortalTab')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={portalTab === 'staff'}
                onClick={() => {
                  setPortalTab('staff');
                  setError(null);
                }}
                className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                  portalTab === 'staff'
                    ? 'bg-white text-blue-950 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {t('staffPortalTab')}
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
              >
                {error}
              </div>
            )}

            {/* STUDENT PORTAL (LOGIN / REGISTER) */}
            {portalTab === 'student' ? (
              <div className="mt-6">
                <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStudentMode('login');
                      setError(null);
                    }}
                    className={`min-h-[40px] text-sm font-semibold pb-2 -mb-3.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      studentMode === 'login'
                        ? 'border-blue-900 text-blue-950'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {t('studentLogin')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStudentMode('register');
                      setError(null);
                    }}
                    className={`min-h-[40px] text-sm font-semibold pb-2 -mb-3.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      studentMode === 'register'
                        ? 'border-blue-900 text-blue-950'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {t('studentRegister')}
                  </button>
                </div>

                {studentMode === 'login' ? (
                  <form onSubmit={handleStudentLogin} className="mt-5 space-y-4">
                    {/* Login Method Switcher: Mobile OR Roll No + Class */}
                    <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                      <button
                        type="button"
                        onClick={() => {
                          setStudentLoginBy('mobile');
                          setError(null);
                        }}
                        className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          studentLoginBy === 'mobile' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {lang === 'or' ? 'ମୋବାଇଲ୍ ନମ୍ବର' : 'Mobile Number'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setStudentLoginBy('roll');
                          setError(null);
                        }}
                        className={`min-h-[38px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                          studentLoginBy === 'roll' ? 'bg-white text-blue-950 shadow-xs' : 'text-slate-600'
                        }`}
                      >
                        {lang === 'or' ? 'ରୋଲ୍ ନମ୍ବର ଓ ଶ୍ରେଣୀ' : 'Roll No & Class'}
                      </button>
                    </div>

                    {studentLoginBy === 'mobile' ? (
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1.5">
                          {t('mobileNumber')}
                        </label>
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          required
                          value={studentMobile}
                          onChange={(e) => setStudentMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          placeholder="9876543210"
                          className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-mono-num text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-sm font-medium text-slate-700 mb-1.5">
                            {t('classLabel')}
                          </label>
                          <select
                            value={studentLoginClass}
                            onChange={(e) => setStudentLoginClass(e.target.value as 'Class 9' | 'Class 10')}
                            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-900 focus:outline-none"
                          >
                            <option value="Class 9">Class 9</option>
                            <option value="Class 10">Class 10</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-sm font-medium text-slate-700 mb-1.5">
                            {t('rollNumber')}
                          </label>
                          <input
                            type="text"
                            required
                            value={studentLoginRoll}
                            onChange={(e) => setStudentLoginRoll(e.target.value)}
                            placeholder="e.g., 101"
                            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 text-sm font-mono-num text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                          />
                        </div>
                      </div>
                    )}

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1.5">
                        {t('password')}
                      </label>
                      <div className="relative">
                        <input
                          type={showPass ? 'text' : 'password'}
                          required
                          value={studentPassword}
                          onChange={(e) => setStudentPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 pr-12 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPass(!showPass)}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                          aria-label={showPass ? 'Hide password' : 'Show password'}
                        >
                          {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full min-h-[48px] rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>{loading ? t('loading') : t('signIn')}</span>
                    </button>

                    <p className="text-center text-xs text-slate-500 pt-2">
                      {lang === 'or' ? 'ନୂତନ ଛାତ୍ରଛାତ୍ରୀ କି?' : 'New Class 9 or Class 10 student?'}{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setStudentMode('register');
                          setError(null);
                        }}
                        className="font-semibold text-blue-900 hover:underline cursor-pointer"
                      >
                        {t('studentRegister')}
                      </button>
                    </p>
                  </form>
                ) : (
                  <form onSubmit={handleStudentRegister} className="mt-5 space-y-3.5">
                    {/* REQUIRED LIVE CAMERA / GALLERY STUDENT PHOTO */}
                    <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-bold text-slate-800">
                          {t('studentPhotoLabel')} <span className="text-red-600">*</span>
                        </label>
                        {regPhoto && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {lang === 'or' ? 'ଫଟୋ ପ୍ରସ୍ତୁତ' : 'Photo Ready (250px)'}
                          </span>
                        )}
                      </div>

                      {cameraOpen ? (
                        <div className="space-y-2.5">
                          <div className="relative mx-auto w-48 h-48 rounded-2xl overflow-hidden bg-slate-900 border-2 border-blue-900">
                            <video
                              ref={videoRef}
                              autoPlay
                              playsInline
                              muted
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={handleCaptureSelfie}
                              className="min-h-[40px] px-4 rounded-xl bg-blue-900 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Camera className="w-4 h-4" />
                              <span>{lang === 'or' ? 'ଫଟୋ ଉଠାନ୍ତୁ' : 'Capture Photo'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={stopCamera}
                              className="min-h-[40px] px-3 rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <X className="w-4 h-4" />
                              <span>{t('cancel')}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-3.5">
                          <div className="w-16 h-16 rounded-2xl overflow-hidden border-2 border-dashed border-slate-300 bg-white flex items-center justify-center shrink-0">
                            {regPhoto ? (
                              <img
                                src={regPhoto}
                                alt="Student preview"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Camera className="w-6 h-6 text-slate-400" />
                            )}
                          </div>
                          <div className="flex flex-wrap gap-2 flex-1">
                            <button
                              type="button"
                              onClick={startLiveCamera}
                              className="min-h-[40px] px-3.5 rounded-xl bg-blue-900 text-white text-xs font-semibold hover:bg-blue-800 inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              {regPhoto ? <RefreshCw className="w-3.5 h-3.5" /> : <Camera className="w-3.5 h-3.5" />}
                              <span>{lang === 'or' ? 'ଲାଇଭ୍ କ୍ୟାମେରା' : 'Live Camera'}</span>
                            </button>
                            <label className="min-h-[40px] px-3.5 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-100 inline-flex items-center gap-1.5 cursor-pointer">
                              <ImageIcon className="w-3.5 h-3.5 text-blue-900" />
                              <span>{lang === 'or' ? 'ଗ୍ୟାଲେରୀ ଅପଲୋଡ୍' : 'Gallery Upload'}</span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => handleGalleryPhotoSelect(e.target.files?.[0] || null)}
                              />
                            </label>
                          </div>
                        </div>
                      )}

                      {cameraError && <p className="text-xs text-amber-800">{cameraError}</p>}
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('fullName')}
                      </label>
                      <input
                        type="text"
                        required
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        placeholder={lang === 'or' ? 'ଛାତ୍ର/ଛାତ୍ରୀଙ୍କ ସମ୍ପୂର୍ଣ୍ଣ ନାମ' : 'e.g., Subham Mohanty'}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t('classLabel')} (Class 9 &amp; 10 Only)
                        </label>
                        <select
                          required
                          value={regClass}
                          onChange={(e) => setRegClass(e.target.value as 'Class 9' | 'Class 10')}
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-semibold text-slate-900 focus:border-blue-900 focus:outline-none"
                        >
                          <option value="Class 9">Class 9</option>
                          <option value="Class 10">Class 10</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t('gender')}
                        </label>
                        <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                          <button
                            type="button"
                            onClick={() => setRegGender('Boy')}
                            className={`min-h-[36px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                              regGender === 'Boy' ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
                            }`}
                          >
                            {t('boy')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRegGender('Girl')}
                            className={`min-h-[36px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                              regGender === 'Girl' ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
                            }`}
                          >
                            {t('girl')}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t('rollNumber')}
                        </label>
                        <input
                          type="text"
                          required
                          value={regRoll}
                          onChange={(e) => setRegRoll(e.target.value)}
                          placeholder="e.g., 14"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-mono-num text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t('mobileNumber')}
                        </label>
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          required
                          value={regMobile}
                          onChange={(e) => setRegMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          placeholder="10-digit mobile"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-mono-num text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('addressLabel')}
                      </label>
                      <input
                        type="text"
                        required
                        value={regAddress}
                        onChange={(e) => setRegAddress(e.target.value)}
                        placeholder={lang === 'or' ? 'ଗ୍ରାମ, ପୋଷ୍ଟ, ଜିଲ୍ଲା' : 'Village / Post / Block'}
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t('password')}
                        </label>
                        <input
                          type="password"
                          minLength={6}
                          required
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          placeholder="Min 6 chars"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {t('confirmPassword')}
                        </label>
                        <input
                          type="password"
                          minLength={6}
                          required
                          value={regConfirm}
                          onChange={(e) => setRegConfirm(e.target.value)}
                          placeholder="Re-enter password"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={loading || !regPhoto}
                      className="w-full min-h-[48px] rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>{loading ? t('loading') : t('createAccount')}</span>
                    </button>
                  </form>
                )}
              </div>
            ) : (
              /* OWNER / ADMIN LOGIN & REGISTRATION */
              <div className="mt-6">
                <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStaffMode('login');
                      setError(null);
                    }}
                    className={`min-h-[40px] text-sm font-semibold pb-2 -mb-3.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      staffMode === 'login'
                        ? 'border-blue-900 text-blue-950'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {t('staffLoginTab')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStaffMode('register');
                      setError(null);
                    }}
                    className={`min-h-[40px] text-sm font-semibold pb-2 -mb-3.5 border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                      staffMode === 'register'
                        ? 'border-blue-900 text-blue-950'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {t('staffRegisterTab')}
                  </button>
                </div>

                {staffMode === 'login' ? (
                  <>
                    <div className="mt-5 flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center shrink-0">
                        <ShieldCheck className="w-5 h-5" />
                      </div>
                      <div>
                        <h2 className="font-display text-base font-bold text-slate-900">
                          {lang === 'or' ? 'ସୁପର ମାଲିକ ଓ ୫ ଆଡମିନ୍ ପ୍ରବେଶ' : 'Super Owner & 5 Admin Direct Login'}
                        </h2>
                        <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                          {lang === 'or'
                            ? 'ସୁପର ମାଲିକ କିମ୍ବା ନିଯୁକ୍ତ ଆଡମିନ୍ (Admin 1–5) ସିଧାସଳଖ ନିଜ ଆଇଡି/ମୋବାଇଲ୍ ଓ ପାସୱାର୍ଡ ଦେଇ ପ୍ରବେଶ କରନ୍ତୁ।'
                            : 'Sign in directly using your Super Owner ID/Mobile or assigned Admin (1–5) credentials.'}
                        </p>
                      </div>
                    </div>

                    <form onSubmit={handleStaffLogin} className="mt-5 space-y-4">
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1.5">
                          {t('loginIdOrMobile')}
                        </label>
                        <input
                          type="text"
                          required
                          value={staffId}
                          onChange={(e) => setStaffId(e.target.value)}
                          placeholder="owner@lnksschool or 10-digit mobile"
                          className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1.5">
                          {t('password')}
                        </label>
                        <div className="relative">
                          <input
                            type={showPass ? 'text' : 'password'}
                            required
                            value={staffPassword}
                            onChange={(e) => setStaffPassword(e.target.value)}
                            placeholder="••••••••"
                            className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-4 pr-12 text-sm text-slate-900 focus:border-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-900/15"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPass(!showPass)}
                            className="absolute right-1.5 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 cursor-pointer"
                            aria-label={showPass ? 'Hide password' : 'Show password'}
                          >
                            {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={loading}
                        className="w-full min-h-[48px] rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                      >
                        <Lock className="w-4 h-4" />
                        <span>{loading ? t('loading') : t('signIn')}</span>
                      </button>
                    </form>
                  </>
                ) : (
                  <form onSubmit={handleStaffRegister} className="mt-5 space-y-3.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('selectStaffRole')}
                      </label>
                      <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-xl">
                        <button
                          type="button"
                          onClick={() => setStaffRegRole('super_owner')}
                          className={`min-h-[40px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                            staffRegRole === 'super_owner' ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
                          }`}
                        >
                          {t('roleSuperOwner')}
                        </button>
                        <button
                          type="button"
                          onClick={() => setStaffRegRole('admin')}
                          className={`min-h-[40px] text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                            staffRegRole === 'admin' ? 'bg-white text-blue-950 shadow-sm' : 'text-slate-600'
                          }`}
                        >
                          {t('roleAdmin')} (1–5)
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{t('fullName')}</label>
                        <input
                          type="text"
                          required
                          value={staffRegName}
                          onChange={(e) => setStaffRegName(e.target.value)}
                          placeholder="e.g., Principal / Admin Name"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">{t('mobileNumber')}</label>
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          required
                          value={staffRegMobile}
                          onChange={(e) => setStaffRegMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          placeholder="10-digit mobile"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-mono-num"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {lang === 'or' ? 'ନୂତନ ଲଗଇନ୍ ପାସୱାର୍ଡ (କମ୍ ସେ କମ୍ ୬ ଅକ୍ଷର)' : 'Set Login Password (min 6 chars)'}
                      </label>
                      <input
                        type="password"
                        minLength={6}
                        required
                        value={staffRegPassword}
                        onChange={(e) => setStaffRegPassword(e.target.value)}
                        placeholder="Create your login password"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {t('verificationPassword')}
                      </label>
                      <input
                        type="password"
                        required
                        value={staffVerifyPassword}
                        onChange={(e) => setStaffVerifyPassword(e.target.value)}
                        placeholder="Enter official school verification password"
                        className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm font-mono-num"
                      />
                    </div>

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full min-h-[48px] rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 active:scale-[0.99] transition-all flex items-center justify-center gap-2 disabled:opacity-60 cursor-pointer"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      <span>{loading ? t('loading') : t('staffRegisterTab')}</span>
                    </button>
                  </form>
                )}
              </div>
            )}
          </section>
        </div>
      </main>

      <footer className="py-4 px-4 border-t border-slate-200 bg-white flex flex-col sm:flex-row items-center justify-between gap-2 max-w-7xl w-full mx-auto text-xs text-slate-500">
        <span>L.N.K.S HIGH SCHOOL · {t('schoolTagline')}</span>
        <span className="text-[10px] tracking-wide text-slate-400">CREATE-BY RAJESH BARIK</span>
      </footer>
    </div>
  );
};
