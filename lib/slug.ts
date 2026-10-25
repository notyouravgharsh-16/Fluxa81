import { prisma } from "@/database/client";

/**
 * Normalizes a string into a URL-safe slug.
 * Example: "Surya Stationery & Xerox" -> "surya-stationery-xerox"
 */
export function slugify(text: string): string {
  return text
    .toString()
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-") // Replace spaces with -
    .replace(/[^\w-]+/g, "") // Remove all non-word chars
    .replace(/--+/g, "-") // Replace multiple - with single -
    .replace(/^-+/, "") // Trim - from start of text
    .replace(/-+$/, ""); // Trim - from end of text
}

/**
 * Generates a unique slug for an organization.
 * If the preferred slug is taken, appends a numeric suffix.
 * This checks ALL records, including soft-deleted ones.
 */
export async function getAvailableOrganizationSlug(preferredSlug: string): Promise<string> {
  const baseSlug = slugify(preferredSlug);
  if (!baseSlug) {
    // Fallback if the name was completely non-alphanumeric
    return `org-${Math.random().toString(36).substring(2, 7)}`;
  }
  
  let slug = baseSlug;
  let counter = 1;

  while (true) {
    // Check if ANY organization (even deleted ones) uses this slug
    const existing = await prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (!existing) {
      return slug;
    }

    counter++;
    slug = `${baseSlug}-${counter}`;
    
    // Safety break
    if (counter > 100) {
      return `${baseSlug}-${Math.random().toString(36).substring(2, 7)}`;
    }
  }
}
