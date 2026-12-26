"use client";

import { useQuery } from "@tanstack/react-query";
import { FileText } from "lucide-react";

import { PHOTO_TAG_LABELS } from "@/features/incidents/lib/form";
import type { IncidentPhoto } from "@/lib/incidents/types";
import { signIncidentPhotoUrl } from "@/services/incidents.service";

/** Signed-URL thumbnail of a photo this person uploaded (private bucket). */
export function PhotoThumb({ photo }: { photo: IncidentPhoto }) {
  const isImage = photo.mime_type.startsWith("image/") && !/hei[cf]$/.test(photo.mime_type);
  const q = useQuery({
    queryKey: ["incident-photo-url", photo.storage_path],
    queryFn: () => signIncidentPhotoUrl(photo.storage_path, 600),
    enabled: isImage,
    staleTime: 5 * 60 * 1000,
  });
  return (
    <figure className="space-y-1">
      <div className="grid aspect-square place-items-center overflow-hidden rounded-lg border bg-muted">
        {isImage && q.data ? (
          // eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL
          <img src={q.data} alt={PHOTO_TAG_LABELS[photo.tag]} className="size-full object-cover" loading="lazy" />
        ) : (
          <FileText className="size-6 text-muted-foreground" aria-hidden />
        )}
      </div>
      <figcaption className="truncate text-xs text-muted-foreground">{PHOTO_TAG_LABELS[photo.tag]}</figcaption>
    </figure>
  );
}
