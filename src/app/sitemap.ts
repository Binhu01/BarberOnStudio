import type { MetadataRoute } from "next";
import { publicSiteOrigin } from "@/lib/public-site";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["/", "/planos", "/termos", "/privacidade"].map(path => ({
    url: new URL(path, publicSiteOrigin).href,
  }));
}
