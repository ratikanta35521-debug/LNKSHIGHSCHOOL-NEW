import React, { useState } from 'react';
import { Download, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { Language } from '../types';

interface PWAInstallButtonProps {
  label?: string;
  compact?: boolean;
  variant?: 'primary' | 'light' | 'outline';
  lang?: Language;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  label = 'Install App',
  compact = false,
  variant = 'primary',
  lang = 'en',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const variantClasses =
    variant === 'light'
      ? 'bg-amber-400 text-slate-950 hover:bg-amber-300 border border-amber-300'
      : variant === 'outline'
      ? 'border border-blue-900/25 bg-blue-50 text-blue-950 hover:bg-blue-100'
      : 'bg-blue-900 text-white hover:bg-blue-800';

  const sizeClasses = compact
    ? 'min-h-[38px] px-2.5 py-1.5 text-xs'
    : 'min-h-[44px] px-4 py-2 text-sm';

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) return;
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold transition-colors active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer ${variantClasses} ${sizeClasses}`}
        title={label}
      >
        {isIOS && !isInstallable ? (
          <Share className="w-4 h-4 shrink-0" />
        ) : (
          <Download className="w-4 h-4 shrink-0" />
        )}
        <span>{label}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm no-print"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl border border-slate-200 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-4 pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-900 flex items-center justify-center shrink-0">
                  <Smartphone className="w-5 h-5" />
                </div>
                <h3 className="font-display text-base font-bold text-slate-900">
                  {lang === 'or' ? 'L.N.K.S ସ୍କୁଲ୍ ଆପ୍ ଇନଷ୍ଟଲ୍ କରନ୍ତୁ' : 'Install L.N.K.S School App'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-600 list-decimal list-inside leading-relaxed">
                <li>
                  {lang === 'or' ? (
                    <>
                      Safari ବ୍ରାଉଜରରେ <strong className="text-slate-900">Share</strong> ଆଇକନ୍ ଟାପ୍ କରନ୍ତୁ।
                    </>
                  ) : (
                    <>
                      Tap the <strong className="text-slate-900">Share</strong> icon in Safari’s toolbar.
                    </>
                  )}
                </li>
                <li>
                  {lang === 'or' ? (
                    <>
                      ତଳକୁ ସ୍କ୍ରୋଲ୍ କରି <strong className="text-slate-900">Add to Home Screen</strong> ବାଛନ୍ତୁ।
                    </>
                  ) : (
                    <>
                      Scroll down and tap <strong className="text-slate-900">Add to Home Screen</strong>.
                    </>
                  )}
                </li>
                <li>
                  {lang === 'or' ? (
                    <>
                      <strong className="text-slate-900">Add</strong> ଟାପ୍ କରନ୍ତୁ ଏବଂ ହୋମ୍ ସ୍କ୍ରିନରୁ ସିଧା ଆପ୍ ଖୋଲନ୍ତୁ।
                    </>
                  ) : (
                    <>
                      Tap <strong className="text-slate-900">Add</strong> to launch L.N.K.S High School as an app.
                    </>
                  )}
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-sm text-slate-600 leading-relaxed">
                <p>
                  {lang === 'or'
                    ? 'Play Store ବିନା ଆପଣଙ୍କ ଫୋନ୍ କିମ୍ବା କମ୍ପ୍ୟୁଟରରେ L.N.K.S High School ଆପ୍ ଇନଷ୍ଟଲ୍ କରନ୍ତୁ:'
                    : 'Install L.N.K.S High School directly onto your home screen without Play Store:'}
                </p>
                <ol className="space-y-2 list-decimal list-inside">
                  <li>
                    {lang === 'or' ? (
                      <>
                        Chrome ବ୍ରାଉଜରର ଉପରେ ଡାହାଣ କୋଣରେ ଥିବା ମେନୁ (<MoreVertical className="inline w-3.5 h-3.5 text-slate-900" />) ଟାପ୍ କରନ୍ତୁ।
                      </>
                    ) : (
                      <>
                        Open your browser menu (<MoreVertical className="inline w-3.5 h-3.5 text-slate-900" />) in Chrome or Edge.
                      </>
                    )}
                  </li>
                  <li>
                    {lang === 'or' ? (
                      <>
                        <strong className="text-slate-900">Install app</strong> କିମ୍ବା{' '}
                        <strong className="text-slate-900">Add to Home screen</strong> ଟାପ୍ କରନ୍ତୁ।
                      </>
                    ) : (
                      <>
                        Tap <strong className="text-slate-900">Install app</strong> or{' '}
                        <strong className="text-slate-900">Add to Home screen</strong>.
                      </>
                    )}
                  </li>
                  <li>
                    {lang === 'or' ? (
                      <>
                        <strong className="text-slate-900">Install</strong> ଦବାନ୍ତୁ — ଆପ୍ ଆଇକନ୍ ଆପଣଙ୍କ ହୋମ୍ ସ୍କ୍ରିନରେ ଆସିଯିବ।
                      </>
                    ) : (
                      <>
                        Confirm <strong className="text-slate-900">Install</strong> to open the portal in full-screen app mode.
                      </>
                    )}
                  </li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[44px] rounded-xl bg-blue-900 text-sm font-semibold text-white hover:bg-blue-800 cursor-pointer"
            >
              {lang === 'or' ? 'ବୁଝିଲି' : 'Got it'}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
