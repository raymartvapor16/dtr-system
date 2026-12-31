import React, { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import {
  CheckCircle2,
  Download,
  Package,
  Share,
  Smartphone,
  X,
} from 'lucide-react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface InstallAppModalProps {
  deferredPrompt: BeforeInstallPromptEvent | null;
  onTriggerPwaInstall: () => Promise<void>;
  onClose: () => void;
}

export const InstallAppModal: React.FC<InstallAppModalProps> = ({
  deferredPrompt,
  onTriggerPwaInstall,
  onClose,
}) => {
  const [apkAvailable, setApkAvailable] = useState<boolean | null>(null);
  const [installing, setInstalling] = useState(false);

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      Capacitor.isNativePlatform());

  const isIos =
    typeof navigator !== 'undefined' &&
    /iphone|ipad|ipod/i.test(navigator.userAgent);

  useEffect(() => {
    let active = true;
    fetch('/downloads/universal-dtr-scanner.apk', { method: 'HEAD' })
      .then((res) => {
        if (!active) return;
        const ct = res.headers.get('content-type') || '';
        // Vite dev server returns text/html for missing files; real APK is binary/octet-stream or vnd.android.package-archive
        setApkAvailable(res.ok && !ct.includes('text/html'));
      })
      .catch(() => {
        if (active) setApkAvailable(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handlePwaClick = async () => {
    setInstalling(true);
    try {
      await onTriggerPwaInstall();
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Install on Your Phone</h2>
              <p className="text-xs text-slate-500">
                Includes built-in offline SQLite database &amp; camera scanner
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {isStandalone && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 flex items-center gap-2.5 text-xs text-emerald-900">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
              <span>
                <strong>Already Installed!</strong> You are running Universal DTR Scanner as an installed app with local SQLite storage.
              </span>
            </div>
          )}

          {/* Option 1: Direct Android APK Package Installer */}
          <div className="rounded-xl border border-slate-200 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <Package className="h-5 w-5 text-emerald-600 mt-0.5 shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Option 1: Android Package Installer (.APK)
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Download the native Android installer package with built-in native SQLite (`@capacitor-community/sqlite`). Tap the downloaded `.apk` file on your Android phone to install.
                  </p>
                </div>
              </div>
            </div>

            {apkAvailable ? (
              <a
                href="/downloads/universal-dtr-scanner.apk"
                download="Universal-DTR-Scanner.apk"
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-700"
              >
                <Download className="h-4 w-4" />
                Download Android Installer (.APK)
              </a>
            ) : (
              <div className="rounded-lg bg-slate-50 border border-slate-200 p-3 text-[11px] text-slate-700 space-y-1.5">
                <div className="font-semibold text-slate-900">
                  APK not yet published to <code>public/downloads/</code>
                </div>
                <p>
                  Build the `.apk` installer on any PC with Android Studio / JDK 17+ using:
                </p>
                <pre className="rounded bg-slate-900 text-emerald-300 p-2 font-mono text-[10px] overflow-x-auto">
                  npm run build:apk
                </pre>
                <p className="text-slate-500">
                  Or push to GitHub to auto-build the downloadable `.apk` via the included GitHub Actions workflow.
                </p>
              </div>
            )}
          </div>

          {/* Option 2: Instant 1-Tap Phone Install (Android & iOS Offline PWA) */}
          <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <Smartphone className="h-5 w-5 text-blue-600 mt-0.5 shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Option 2: Instant Install on Phone (Android &amp; iOS)
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Installs directly to your phone&rsquo;s Home Screen with full offline Service Worker caching and embedded SQLite database.
                </p>
              </div>
            </div>

            {deferredPrompt ? (
              <button
                type="button"
                disabled={installing}
                onClick={handlePwaClick}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700 cursor-pointer disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                {installing ? 'Opening Phone Installer...' : 'Install App on Phone Now'}
              </button>
            ) : isIos ? (
              <div className="rounded-lg bg-white border border-blue-200 p-3 text-xs text-slate-700 space-y-1">
                <div className="font-semibold text-blue-900 flex items-center gap-1.5">
                  <Share className="h-3.5 w-3.5" /> iPhone / iPad Installation Steps:
                </div>
                <ol className="list-decimal list-inside space-y-0.5 text-[11px]">
                  <li>Tap the <strong>Share</strong> icon in Safari&rsquo;s toolbar.</li>
                  <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                  <li>Tap <strong>Add</strong> — the app &amp; SQLite DB will run offline from your home screen.</li>
                </ol>
              </div>
            ) : (
              <div className="rounded-lg bg-white border border-blue-200 p-3 text-[11px] text-slate-700">
                Open this app in <strong>Chrome (Android)</strong> or <strong>Edge</strong> over HTTPS (or localhost) and tap the browser menu → <strong>Install app / Add to Home screen</strong>.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
