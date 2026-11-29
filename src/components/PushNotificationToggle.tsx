import React, { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing, CheckCircle2, Loader2 } from 'lucide-react';
import { createTranslator } from '../i18n';
import { apiRequest } from '../lib/api';
import { Language } from '../types';

interface PushNotificationToggleProps {
  lang: Language;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export const PushNotificationToggle: React.FC<PushNotificationToggleProps> = ({ lang }) => {
  const t = createTranslator(lang);
  const [supported, setSupported] = useState(true);
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const isPushSupported =
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      'Notification' in window;

    if (!isPushSupported) {
      setSupported(false);
      setPermission('unsupported');
      return;
    }

    setPermission(Notification.permission);

    navigator.serviceWorker
      .getRegistration('/')
      .then(async (reg) => {
        const registration = reg || (await navigator.serviceWorker.ready.catch(() => null));
        if (!registration || !active) return;
        const existingSub = await registration.pushManager.getSubscription();
        if (active && existingSub) {
          setSubscribed(true);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const handleEnable = async () => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
        throw new Error(
          lang === 'or'
            ? 'ଏହି ବ୍ରାଉଜରରେ ପୁଶ୍ ନୋଟିଫିକେସନ୍ ଉପଲବ୍ଧ ନାହିଁ। Chrome କିମ୍ବା ଇନଷ୍ଟଲ୍ ହୋଇଥିବା ଆପ୍ ବ୍ୟବହାର କରନ୍ତୁ।'
            : 'Push notifications are not supported in this browser. Try Chrome or install the app to your home screen.'
        );
      }

      const perm = await Notification.requestPermission();
      setPermission(perm);

      if (perm !== 'granted') {
        throw new Error(
          lang === 'or'
            ? 'ନୋଟିଫିକେସନ୍ ଅନୁମତି ଅସ୍ୱୀକାର କରାଯାଇଛି। ବ୍ରାଉଜର୍ ସେଟିଂସ୍ ରୁ ଅନୁମତି ଦିଅନ୍ତୁ।'
            : 'Notification permission was blocked. Please allow notifications in your browser settings.'
        );
      }

      let registration = await navigator.serviceWorker.getRegistration('/');
      if (!registration) {
        registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      }
      await navigator.serviceWorker.ready;

      const { publicKey } = await apiRequest<{ publicKey: string }>('/api/push/vapid-public-key');
      if (!publicKey) {
        throw new Error('Server push configuration is not ready yet.');
      }

      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
        });
      }

      await apiRequest('/api/push/subscribe', {
        method: 'POST',
        body: { subscription: subscription.toJSON() },
      });

      setSubscribed(true);
      setStatusMessage(
        lang === 'or'
          ? 'ନୂତନ ନୋଟିସ୍, PDF ଓ ଫଟୋ ଅପଲୋଡ୍ ହେଲେ ଆପଣଙ୍କୁ ତୁରନ୍ତ ସୂଚନା ମିଳିବ।'
          : 'You will now receive instant alerts for new Notices, PDFs, Photos, and Results.'
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : lang === 'or'
          ? 'ନୋଟିଫିକେସନ୍ ଚାଲୁ କରିହେଲା ନାହିଁ।'
          : 'Could not enable push notifications.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDisable = async () => {
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const registration = await navigator.serviceWorker.getRegistration('/');
      const existingSub = registration ? await registration.pushManager.getSubscription() : null;
      if (existingSub) {
        const endpoint = existingSub.endpoint;
        await existingSub.unsubscribe().catch(() => {});
        await apiRequest('/api/push/unsubscribe', {
          method: 'POST',
          body: { endpoint },
        }).catch(() => {});
      }
      setSubscribed(false);
      setStatusMessage(
        lang === 'or'
          ? 'ଏହି ଡିଭାଇସ୍ ପାଇଁ ପୁଶ୍ ନୋଟିଫିକେସନ୍ ବନ୍ଦ କରାଗଲା।'
          : 'Push notifications turned off for this device.'
      );
    } catch {
      setErrorMessage(
        lang === 'or' ? 'ନୋଟିଫିକେସନ୍ ବନ୍ଦ କରିହେଲା ନାହିଁ।' : 'Could not disable notifications.'
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-white border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
      <div className="flex items-start gap-3.5 min-w-0">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
            subscribed ? 'bg-emerald-50 text-emerald-700' : 'bg-blue-50 text-blue-900'
          }`}
        >
          {subscribed ? <BellRing className="w-5 h-5" /> : <Bell className="w-5 h-5" />}
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="font-display text-sm sm:text-base font-bold text-slate-900">
              {lang === 'or' ? 'ବିଦ୍ୟାଳୟ ପୁଶ୍ ନୋଟିଫିକେସନ୍' : 'Instant School Alerts'}
            </h2>
            {subscribed && (
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('notificationsEnabled')}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
            {lang === 'or'
              ? 'ନୂତନ ବିଜ୍ଞପ୍ତି, ଅଧ୍ୟୟନ PDF, ଫଟୋ କିମ୍ବା ପରୀକ୍ଷା ଫଳ ପ୍ରକାଶ ପାଇଲେ ତୁରନ୍ତ ଫୋନରେ ସୂଚନା ପାଆନ୍ତୁ।'
              : 'Get instant alerts on your phone whenever Teachers upload a new Notice, Study PDF, Photo, or Exam Result.'}
          </p>
          {statusMessage && <p className="mt-1.5 text-xs font-medium text-emerald-700">{statusMessage}</p>}
          {errorMessage && <p className="mt-1.5 text-xs font-medium text-red-700">{errorMessage}</p>}
          {!supported && (
            <p className="mt-1 text-xs text-amber-700">
              {lang === 'or'
                ? 'ଆଇଫୋନରେ ନୋଟିଫିକେସନ୍ ପାଇଁ ପ୍ରଥମେ "Add to Home Screen" କରି ଆପ୍ ଇନଷ୍ଟଲ୍ କରନ୍ତୁ।'
                : 'On iPhone/iPad, install the app to your Home Screen first to receive push notifications.'}
            </p>
          )}
          {supported && permission === 'denied' && !errorMessage && (
            <p className="mt-1 text-xs text-amber-700">
              {lang === 'or'
                ? 'ବ୍ରାଉଜରରେ ନୋଟିଫିକେସନ୍ ବ୍ଲକ୍ ଅଛି। ସାଇଟ୍ ସେଟିଂସ୍ ରୁ ଏହାକୁ Allow କରନ୍ତୁ।'
                : 'Notifications are currently blocked in browser site settings. Allow them to subscribe.'}
            </p>
          )}
        </div>
      </div>

      <div className="shrink-0">
        {subscribed ? (
          <button
            type="button"
            disabled={busy}
            onClick={handleDisable}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50 disabled:opacity-60 inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellOff className="w-4 h-4" />}
            <span>{lang === 'or' ? 'ନୋଟିଫିକେସନ୍ ବନ୍ଦ କରନ୍ତୁ' : 'Turn Off Alerts'}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={busy || !supported}
            onClick={handleEnable}
            className="w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl bg-blue-900 text-white text-sm font-semibold hover:bg-blue-800 disabled:opacity-60 inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer"
          >
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <BellRing className="w-4 h-4" />}
            <span>{t('enableNotifications')}</span>
          </button>
        )}
      </div>
    </section>
  );
};
