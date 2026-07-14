import { createContext, use, useEffect, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { loadAppSettings, mergeDeploymentSettings, type AppSettings } from "../lib/settings";
import type { DeploymentConfig } from "../types";

interface ConfigContextValue {
  deployment: DeploymentConfig;
  settings: AppSettings;
  setSettings: (settings: AppSettings) => void;
}

const fallbackDeployment: DeploymentConfig = {
  configured: false,
  network: "devnet",
  moduleAddress: "",
  restUrl: "https://api.devnet.aptoslabs.com/v1",
};

const ConfigContext = createContext<ConfigContextValue | null>(null);

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [deployment, setDeployment] = useState(fallbackDeployment);
  const [settings, setSettings] = useState(() => mergeDeploymentSettings(fallbackDeployment, loadAppSettings()));

  useEffect(() => {
    let active = true;
    api.config().then((next) => {
      if (!active) return;
      setDeployment(next);
      setSettings(mergeDeploymentSettings(next, loadAppSettings()));
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  return <ConfigContext value={{ deployment, settings, setSettings }}>{children}</ConfigContext>;
}

export function useConfig() {
  const context = use(ConfigContext);
  if (!context) throw new Error("ConfigProvider is missing");
  return context;
}
