import { DndContext, KeyboardSensor, PointerSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type KeyboardCoordinateGetter } from "@dnd-kit/core";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import DragIndicatorIcon from "@mui/icons-material/DragIndicator";
import { Box, List } from "@mui/material";
import { ProjectIcon } from "../projects/ProjectIcon";
import { FoldArrow } from "../tasks/FoldButton";
import { setProjectFolded, useFoldedProjects } from "../tasks/folding";
import { useTaskActions } from "../tasks/TaskActions";
import { NavItem } from "./NavItem";
import { useMoveProject, type ProjectNode } from "./projects";

function SidebarProject({ project, tree, alone }: { project: ProjectNode; tree: ProjectNode[]; alone: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: project.id, disabled: alone });
  const folded = useFoldedProjects().has(project.id);
  const isParent = tree.some((p) => p.parent_id === project.id);
  return (
    <Box
      component="li"
      ref={setNodeRef}
      sx={{
        listStyle: "none",
        position: "relative",
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
        bgcolor: isDragging ? "action.hover" : undefined,
        zIndex: isDragging ? 1 : undefined,
      }}
    >
      <Box
        sx={{
          position: "relative",
          "& > a": { pr: isParent ? 8 : alone ? 2 : 4.5 },
          "& > .drag-handle": { opacity: { xs: 0.6, md: 0 } },
          "&:hover > .drag-handle, & > .drag-handle:focus-visible": { opacity: 1 },
        }}
      >
        <NavItem to={`/projects/${project.id}`} projectId={project.id} depth={project.depth} icon={<ProjectIcon project={project} />} label={project.name} />
        {isParent && (
          <Box sx={{ position: "absolute", top: 0, bottom: 0, right: 34, display: "flex", alignItems: "center" }}>
            <FoldArrow label={`Sub-projects of ${project.name}`} folded={folded} onFold={(fold) => setProjectFolded(project.id, fold)} />
          </Box>
        )}
        {!alone && (
          <Box
            ref={setActivatorNodeRef}
            className="drag-handle"
            {...attributes}
            {...listeners}
            aria-label={`Move project ${project.name}`}
            sx={{ position: "absolute", top: 0, bottom: 0, right: 0, px: 1, cursor: "grab", touchAction: "none", color: "text.secondary", display: "flex", alignItems: "center" }}
          >
            <DragIndicatorIcon fontSize="small" />
          </Box>
        )}
      </Box>
      {!folded && <SidebarProjects tree={tree} parent={project} />}
    </Box>
  );
}

/**
 * One arrow press is one place. A project is as tall as its unfolded sub-projects, so the
 * dragged one is centred on its neighbour: dnd-kit's own getter skips or ignores tall ones.
 */
function toNeighbour(ids: string[]): KeyboardCoordinateGetter {
  return (event, { currentCoordinates, context: { active, over, droppableRects, collisionRect } }) => {
    const step = event.code === "ArrowDown" ? 1 : event.code === "ArrowUp" ? -1 : 0;
    if (!step || !active || !collisionRect) return;
    event.preventDefault();
    const target = droppableRects.get(ids[ids.indexOf(String(over?.id ?? active.id)) + step]);
    if (!target) return currentCoordinates;
    const delta = target.top + target.height / 2 - (collisionRect.top + collisionRect.height / 2);
    return { x: currentCoordinates.x, y: currentCoordinates.y + delta };
  };
}

/**
 * The projects of one parent, each followed by its sub-projects, reordered by drag and drop
 * (ORG-02). A project stays under its parent, which its Edit dialog changes.
 */
export function SidebarProjects({ tree, parent }: { tree: ProjectNode[]; parent?: ProjectNode }) {
  const move = useMoveProject();
  const { offerUndo, fail } = useTaskActions();
  const siblings = tree.filter((p) => p.parent_id === (parent?.id ?? null));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: toNeighbour(siblings.map((p) => p.id)) }),
  );
  if (siblings.length === 0) return null;

  const onDragEnd = async ({ active, over }: DragEndEvent) => {
    const from = siblings.findIndex((p) => p.id === active.id);
    const to = siblings.findIndex((p) => p.id === over?.id);
    if (from < 0 || to < 0 || from === to) return;
    const project = siblings[from];
    try {
      await move.mutateAsync({ project, index: to });
      offerUndo("Project moved", () => move.mutateAsync({ project, index: from }));
    } catch (e) {
      fail(`Not moved: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={(event) => void onDragEnd(event)}>
      <SortableContext items={siblings.map((p) => p.id)} strategy={verticalListSortingStrategy}>
        <List disablePadding aria-label={parent ? `Sub-projects of ${parent.name}` : "Projects"}>
          {siblings.map((project) => (
            <SidebarProject key={project.id} project={project} tree={tree} alone={siblings.length === 1} />
          ))}
        </List>
      </SortableContext>
    </DndContext>
  );
}
