"use client";
import { createContext } from "react";
import type { Location } from "@/types";

// Applied bootstrap snapshot, never live editor/refetch state.
export const PurchaseUiContext = createContext<Location[] | null>(null);
