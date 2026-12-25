import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BranchSettingsGroups } from "@/components/admin/BranchSettingsGroups";
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById("root")!).render(<QueryClientProvider client={client}><BranchSettingsGroups owner="f0250000-0000-4000-8000-000000000001" /></QueryClientProvider>);
