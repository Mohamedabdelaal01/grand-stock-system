"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Direction } from "radix-ui";
import { useState } from "react";
import { Toaster } from "sonner";

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { refetchInterval: 20_000, staleTime: 5_000, retry: 1 },
          mutations: { retry: 0 },
        },
      }),
  );
  return (
    <Direction.Provider dir="rtl">
      <QueryClientProvider client={client}>
        {children}
        <Toaster
          dir="rtl"
          position="top-center"
          toastOptions={{
            className: "font-sans",
            style: {
              background: "#FFFFFF",
              color: "#1C1917",
              border: "1px solid #E8E2D9",
              borderRadius: 10,
              fontSize: 15,
            },
          }}
        />
      </QueryClientProvider>
    </Direction.Provider>
  );
}
