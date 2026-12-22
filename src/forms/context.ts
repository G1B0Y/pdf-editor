import { createContext, useContext } from "react";
import type { Fields } from "../store";
import type { FieldDef } from "./model";

/** The form as it stands, for views that only show it (thumbnails). */
export type FormView = { values: Fields; computed: Record<string, string>; byPage: Map<string, FieldDef[]> };
export const FormValues = createContext<FormView>({ values: {}, computed: {}, byPage: new Map() });
export const useFormValues = () => useContext(FormValues);
