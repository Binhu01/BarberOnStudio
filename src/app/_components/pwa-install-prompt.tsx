"use client";

import { MonitorDown } from "lucide-react";
import { createContext, useContext, useEffect, useId, useState, type ReactNode } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const InstallContext = createContext<{
  installed: boolean;
  promptEvent: BeforeInstallPromptEvent | null;
  clearPrompt: () => void;
  markInstalled: () => void;
} | null>(null);

export function PWAInstallProvider({ children }: { children: ReactNode }) {
  const [promptEvent, setPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    // Remove the legacy worker so authenticated navigation always uses the network.
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) void registration.unregister();
      }).catch(() => {});
    }

    function capturePrompt(event: Event) {
      event.preventDefault();
      setPromptEvent(event as BeforeInstallPromptEvent);
    }
    function markInstalled() {
      setInstalled(true);
      setPromptEvent(null);
    }

    window.addEventListener("beforeinstallprompt", capturePrompt);
    window.addEventListener("appinstalled", markInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", capturePrompt);
      window.removeEventListener("appinstalled", markInstalled);
    };
  }, []);

  return (
    <InstallContext.Provider value={{
      installed,
      promptEvent,
      clearPrompt: () => setPromptEvent(null),
      markInstalled: () => setInstalled(true),
    }}>
      {children}
    </InstallContext.Provider>
  );
}

export function InstallDashboardButton() {
  const install = useContext(InstallContext);
  const instructionsId = useId();
  const [showInstructions, setShowInstructions] = useState(false);
  const [installing, setInstalling] = useState(false);

  async function handleInstall() {
    const promptEvent = install?.promptEvent;
    if (!promptEvent) {
      setShowInstructions((shown) => !shown);
      return;
    }

    install.clearPrompt();
    setShowInstructions(false);
    setInstalling(true);
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      if (outcome === "accepted") install.markInstalled();
    } catch {
      setShowInstructions(true);
    } finally {
      setInstalling(false);
    }
  }

  if (install?.installed) return null;

  return (
    <div className="max-w-sm space-y-2 [@media(display-mode:standalone)]:hidden">
      <button
        type="button"
        disabled={installing}
        aria-expanded={showInstructions}
        aria-controls={instructionsId}
        onClick={handleInstall}
        className="inline-flex items-center gap-2 rounded-lg border border-barber-border px-3 py-2 text-sm font-medium text-barber-gold hover:bg-barber-gold/10 disabled:opacity-60"
      >
        <MonitorDown className="size-4" aria-hidden="true" />
        Instalar painel
      </button>
      <div id={instructionsId} hidden={!showInstructions} className="space-y-2 rounded-lg border border-barber-border bg-barber-graphite p-3 text-sm text-barber-muted">
        <p className="font-medium text-barber-white">Instalação no Windows</p>
        <p><strong>Chrome</strong> — Abra o menu ⋮, escolha <strong>Transmitir, salvar e compartilhar</strong> e selecione <strong>Instalar esta página como um app</strong>.</p>
        <p><strong>Edge</strong> — Abra o menu ⋯, escolha <strong>Mais ferramentas → Aplicativos → Instalar este site como um aplicativo</strong>.</p>
        <p>Depois de instalar, crie o atalho da área de trabalho nas opções do app ou fixe o ícone na barra de tarefas.</p>
      </div>
    </div>
  );
}
