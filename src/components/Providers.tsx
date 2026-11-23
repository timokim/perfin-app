"use client";

import { AuthProvider } from "@/lib/auth-context";
import { DataProvider } from "@/lib/data-context";
import { UndoProvider } from "@/lib/undo-context";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <AuthProvider>
      <DataProvider>
        <UndoProvider>{children}</UndoProvider>
      </DataProvider>
    </AuthProvider>
  );
}
