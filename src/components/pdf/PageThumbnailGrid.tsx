import React, { useEffect, useRef } from 'react';
import {
  DndContext,
  DragEndEvent,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Check, GripVertical } from 'lucide-react';

export interface ThumbnailPageItem {
  id: string;
  pageNumber: number;
  rotation?: number;
}

interface SingleThumbnailProps {
  pdfDoc: PDFDocumentProxy;
  item: ThumbnailPageItem;
  isActive: boolean;
  isSelected: boolean;
  selectable: boolean;
  onSelect: (e: React.MouseEvent, item: ThumbnailPageItem) => void;
}

const SortableThumbnailCard: React.FC<SingleThumbnailProps> = ({
  pdfDoc,
  item,
  isActive,
  isSelected,
  selectable,
  onSelect,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  useEffect(() => {
    let cancelled = false;
    const renderThumb = async () => {
      if (!canvasRef.current) {
        return;
      }
      const page = await pdfDoc.getPage(item.pageNumber);
      if (cancelled || !canvasRef.current) {
        return;
      }
      const viewport = page.getViewport({
        scale: 0.28,
        rotation: (page.rotate + (item.rotation ?? 0)) % 360,
      });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return;
      }
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const task = page.render({ canvasContext: ctx, viewport });
      try {
        await task.promise;
      } catch {
        // Ignore cancellation on unmount
      }
    };
    renderThumb();
    return () => {
      cancelled = true;
    };
  }, [pdfDoc, item.pageNumber, item.rotation]);

  return (
    <div
      ref={setNodeRef}
      style={style}
      onClick={(e) => onSelect(e, item)}
      className={`group relative flex cursor-pointer flex-col items-center rounded-xl border p-2 transition ${
        isActive || isSelected
          ? 'border-indigo-500 bg-indigo-50/70 ring-2 ring-indigo-500/20 dark:bg-indigo-950/40'
          : 'border-slate-200 bg-white hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900'
      }`}
    >
      {/* Drag Handle */}
      <button
        type="button"
        {...attributes}
        {...listeners}
        onClick={(e) => e.stopPropagation()}
        className="absolute left-1.5 top-1.5 rounded bg-white/90 p-0.5 text-slate-400 opacity-0 shadow-sm transition group-hover:opacity-100 hover:text-slate-700 dark:bg-slate-800/90"
        title="Drag to reorder"
      >
        <GripVertical className="h-3.5 w-3.5" />
      </button>

      {selectable && isSelected && (
        <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-indigo-600 text-white shadow">
          <Check className="h-3 w-3" />
        </span>
      )}

      <div className="flex h-36 w-full items-center justify-center overflow-hidden rounded-lg bg-slate-100 dark:bg-slate-950">
        <canvas ref={canvasRef} className="max-h-full max-w-full object-contain" />
      </div>

      <div className="mt-1.5 flex w-full items-center justify-between px-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
        <span>Page {item.pageNumber}</span>
        {item.rotation ? <span>{item.rotation}°</span> : null}
      </div>
    </div>
  );
};

interface PageThumbnailGridProps {
  pdfDoc: PDFDocumentProxy;
  items: ThumbnailPageItem[];
  activePage?: number;
  selectedIds?: string[];
  selectable?: boolean;
  onItemClick?: (e: React.MouseEvent, item: ThumbnailPageItem) => void;
  onReorder?: (nextItems: ThumbnailPageItem[]) => void;
}

export const PageThumbnailGrid: React.FC<PageThumbnailGridProps> = ({
  pdfDoc,
  items,
  activePage,
  selectedIds = [],
  selectable = false,
  onItemClick,
  onReorder,
}) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id || !onReorder) {
      return;
    }
    const oldIndex = items.findIndex((i) => i.id === active.id);
    const newIndex = items.findIndex((i) => i.id === over.id);
    if (oldIndex !== -1 && newIndex !== -1) {
      onReorder(arrayMove(items, oldIndex, newIndex));
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={items.map((i) => i.id)} strategy={rectSortingStrategy}>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
          {items.map((item) => (
            <SortableThumbnailCard
              key={item.id}
              pdfDoc={pdfDoc}
              item={item}
              isActive={activePage === item.pageNumber}
              isSelected={selectedIds.includes(item.id)}
              selectable={selectable}
              onSelect={(e, it) => onItemClick?.(e, it)}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
};
