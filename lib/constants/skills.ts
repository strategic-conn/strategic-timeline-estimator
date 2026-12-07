/**
 * Curated starter list of common technologies for the skills editor's
 * suggestions. Not exhaustive and not enforced — freeform entry still works;
 * these + skills already used across the team seed the recommendation chips so
 * naming stays consistent ("Next.js", not "nextjs"/"NextJS").
 *
 * Grouped by what someone does, so profile setup can put a designer's tools
 * first instead of eight programming languages. A skill may sit in several
 * groups; the names are the same strings the assignment planner matches on.
 */
export const SKILL_GROUPS = {
  development: {
    label: "Development",
    skills: [
      "WordPress", "Elementor", "WooCommerce", "Shopify", "PHP", "JavaScript", "TypeScript",
      "React", "Next.js", "HTML", "CSS", "Tailwind CSS", "Sass", "Node.js", "Laravel",
      "REST APIs", "GraphQL", "SQL", "MySQL", "PostgreSQL", "Supabase", "Firebase",
      "Webflow", "Wix", "Squarespace", "Contentful", "Vue", "Nuxt", "Angular", "Svelte",
      "React Native", "Python", "Django", "Ruby", "Rails", "Go", "Java", "C#", "Express",
      "NestJS", "MongoDB", "Redis", "AWS", "Vercel", "Docker", "CI/CD", "Automation",
      "InMotion Hosting",
    ],
  },
  design: {
    label: "Design",
    skills: [
      "Figma", "UI/UX Design", "Branding", "Photoshop", "Illustrator", "Adobe XD",
      "Webflow", "Elementor", "Accessibility (a11y)",
    ],
  },
  qa: {
    label: "QA & testing",
    skills: ["Quality Assurance", "Accessibility (a11y)", "WordPress", "Shopify", "WooCommerce"],
  },
  pm: {
    label: "Project management",
    skills: ["Project Management", "WordPress", "Shopify", "SEO"],
  },
  content: {
    label: "Content & SEO",
    skills: ["Copywriting", "SEO", "WordPress", "Shopify", "WooCommerce"],
  },
} as const satisfies Record<string, { label: string; skills: readonly string[] }>;

export type SkillGroup = keyof typeof SKILL_GROUPS;

export const COMMON_SKILLS: string[] = [
  ...new Set(Object.values(SKILL_GROUPS).flatMap((g) => g.skills)),
];
