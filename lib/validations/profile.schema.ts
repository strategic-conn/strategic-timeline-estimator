import { z } from "zod";

export const profileFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters"),
  email: z.string().trim().email("Enter a valid email address"),
  // No avatar_url: the photo is uploaded and saved on its own (ProfileForm).
});

export type ProfileFormValues = z.infer<typeof profileFormSchema>;
