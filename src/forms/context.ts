import { createContext, useContext } from "react";
import type { Fields } from "../store";

/** The form values the user changed, for views that only show them (thumbnails). */
export const FormValues = createContext<Fields>({});
export const useFormValues = () => useContext(FormValues);
