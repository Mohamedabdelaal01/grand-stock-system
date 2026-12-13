import { ListSkeleton, Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <div aria-busy="true" aria-label="بيحمّل">
      <Skeleton className="mb-5 h-8 w-48" />
      <ListSkeleton rows={5} />
    </div>
  );
}
