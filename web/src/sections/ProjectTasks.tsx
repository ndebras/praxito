import { Typography } from "@mui/material";
import { useQueryClient } from "@tanstack/react-query";
import { api, unwrap, type Task } from "../api/client";
import { SortableTaskList } from "../tasks/SortableTaskList";
import { refreshTasksAndLabels, taskTree } from "../tasks/useTasks";
import { InlineAdd, SectionHeader } from "./SectionHeader";
import { useSectionChange, useSections } from "./sections";

/**
 * Open tasks of the Inbox or a project: first those outside any section, then each
 * section with its tasks (ORG-03), and a button to add a section.
 */
export function ProjectTasks({
  projectId,
  label,
  tasks,
  today,
  empty,
}: {
  projectId: string;
  label: string;
  tasks: Task[];
  today: string;
  empty: string;
}) {
  const client = useQueryClient();
  const sections = useSections(projectId).data ?? [];
  const change = useSectionChange();
  const loose = tasks.filter((t) => !t.section_id || !sections.some((s) => s.id === t.section_id));
  const addTo = (sectionId: string) => async (text: string) => {
    await unwrap(api.POST("/api/v1/quick-add", { body: { text, section_id: sectionId, parse_dates: true } }));
    await refreshTasksAndLabels(client);
  };

  return (
    <>
      {loose.length > 0 && (
        <SortableTaskList label={label} tasks={taskTree(loose)} today={today} projectId={projectId} sectionId={null} />
      )}
      {loose.length === 0 && sections.length === 0 && (
        <Typography color="text.secondary" sx={{ py: 4, textAlign: "center" }}>
          {empty}
        </Typography>
      )}
      {sections.map((section, index) => {
        const own = tasks.filter((t) => t.section_id === section.id);
        return (
          <section key={section.id} aria-label={section.name}>
            <SectionHeader section={section} index={index} count={sections.length} />
            {own.length > 0 && (
              <SortableTaskList label={`${section.name} tasks`} tasks={taskTree(own)} today={today} projectId={projectId} sectionId={section.id} />
            )}
            <InlineAdd suggestLabels label="Add task" placeholder={`New task in ${section.name}`} onSubmit={addTo(section.id)} />
          </section>
        );
      })}
      <InlineAdd
        label="Add section"
        placeholder="Section name"
        onSubmit={(name) => change.mutateAsync({ kind: "create", projectId, name })}
      />
    </>
  );
}
