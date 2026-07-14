import { createContext, use, useState, type ReactNode } from "react";

export type StatusKind = "idle" | "ok" | "error";
interface StatusValue {
  message: string;
  kind: StatusKind;
  setStatus: (message: string, kind?: StatusKind) => void;
}

const StatusContext = createContext<StatusValue | null>(null);

export function StatusProvider({ children }: { children: ReactNode }) {
  const [status, setState] = useState({ message: "Connecting to quote service", kind: "idle" as StatusKind });
  const setStatus = (message: string, kind: StatusKind = "idle") => setState({ message, kind });
  return <StatusContext value={{ ...status, setStatus }}>{children}</StatusContext>;
}

export function useStatus() {
  const context = use(StatusContext);
  if (!context) throw new Error("StatusProvider is missing");
  return context;
}
