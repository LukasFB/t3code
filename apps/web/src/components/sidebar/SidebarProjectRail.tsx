import { Combobox as BaseCombobox } from "@base-ui/react/combobox";
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToVerticalAxis } from "@dnd-kit/modifiers";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { groupIconFallbacks } from "@t3tools/client-runtime/state/project-grouping";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import {
  FolderIcon,
  FolderPlusIcon,
  FunnelIcon,
  FunnelXIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useOrderWhileOpen } from "../../hooks/useOrderWhileOpen";
import { useProjectPin } from "../../hooks/useProjectGroupUpdate";
import { shortcutLabelForCommand } from "../../keybindings";
import { cn } from "../../lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useEnvironmentMachines, usePrimaryEnvironmentId } from "../../state/environments";
import { ProjectRowActions } from "../ProjectComboboxRow";
import { ProjectEnvironmentBadge } from "../ProjectEnvironmentBadge";
import { ProjectFavicon } from "../ProjectFavicon";
import { ProjectPinButton, isProjectPinShortcut } from "../ProjectPinButton";
import {
  ADD_PROJECT_SCOPE_ITEM_VALUE,
  animateSidebarLayoutChanges,
  filterSidebarProjectScopeItems,
  orderItemsByPreferredIds,
} from "../Sidebar.logic";
import { textDirection } from "../../textDirection";
import { useVirtualizedCombobox, VirtualizedComboboxList } from "../VirtualizedComboboxList";
import { Button } from "../ui/button";
import { Combobox, ComboboxEmpty, ComboboxItem, useComboboxFilter } from "../ui/combobox";
import { SidebarInput, SidebarMenuButton } from "../ui/sidebar";

const RailOrder = Schema.Array(Schema.String);
const defaultOrder: readonly string[] = [];

function SortableProjectIcon({
  id,
  children,
  className,
}: {
  id: string;
  children: ReactNode;
  className?: string;
}) {
  const { setNodeRef, listeners, transform, transition, isDragging, isSorting } = useSortable({
    id,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  return (
    <div
      ref={setNodeRef}
      data-sorting={isSorting || undefined}
      onPointerDownCapture={(event) => {
        if (!(event.target instanceof Element && event.target.closest("button"))) {
          listeners?.onPointerDown?.(event);
        }
      }}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        "touch-pan-y",
        className,
        isDragging && "relative z-10 rounded-md bg-sidebar shadow-md",
      )}
    >
      {children}
    </div>
  );
}

export function SidebarProjectRail(props: {
  projects: readonly SidebarProjectSnapshot[];
  listedProjectKeys: ReadonlySet<string>;
  selection: readonly string[] | null;
  paused: boolean;
  showEnvironments: boolean;
  keybindings: ResolvedKeybindingsConfig;
  onSelect: (keys: readonly string[] | null) => void;
  onToggle: () => void;
  onOpenSettings: (project: SidebarProjectSnapshot) => void;
  onAdd: () => void;
}) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const focusBeforeHover = useRef<HTMLElement | null>(null);
  const combobox = useVirtualizedCombobox();
  const suppressSelection = useRef(false);
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentMachines = useEnvironmentMachines();
  const { canPinProjectGroup, toggleProjectGroupPin } = useProjectPin();
  const [order, setOrder] = useLocalStorage(
    "t3code:sidebar-project-rail-order",
    defaultOrder,
    RailOrder,
  );
  const stable = useOrderWhileOpen(props.projects, (project) => project.projectKey, expanded);
  const projects = orderItemsByPreferredIds({
    items: stable,
    preferredIds: order,
    getId: (project) => project.projectKey,
  });
  const listedProjects = query.trim()
    ? projects
    : projects.filter(
        (project) =>
          project.pinned ||
          project.memberProjectRefs.some((ref) =>
            props.listedProjectKeys.has(`${ref.environmentId}:${ref.projectId}`),
          ),
      );
  const items = [
    { value: "all", label: gt`All projects`, project: null },
    ...listedProjects.map((project) => ({
      value: project.projectKey,
      label: project.displayName,
      project,
    })),
    { value: ADD_PROJECT_SCOPE_ITEM_VALUE, label: gt`Add project`, project: null },
  ];
  const filter = useComboboxFilter();
  const filtered = filterSidebarProjectScopeItems({
    items,
    query,
    matches: (item, term) => filter.contains(item.label.normalize("NFC"), term.normalize("NFC")),
  });
  const visibleKeys = filtered.map((item) => item.value);
  const selectedKeys = new Set(props.selection ?? ["all"]);
  const selectedRows = filtered.map((item) => selectedKeys.has(item.value));
  const keys = filtered.flatMap((item) => (item.project ? [item.value] : []));
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const close = () => {
    setExpanded(false);
    setQuery("");
  };
  const dismiss = () => {
    close();
    if (document.activeElement === inputRef.current) {
      if (focusBeforeHover.current?.isConnected)
        focusBeforeHover.current.focus({ preventScroll: true });
      else inputRef.current?.blur();
    }
    focusBeforeHover.current = null;
  };
  const select = (value: string, shift: boolean) => {
    if (value === ADD_PROJECT_SCOPE_ITEM_VALUE) {
      close();
      props.onAdd();
    } else if (value === "all") {
      props.onSelect(null);
    } else if (shift) {
      const selection = props.selection ?? [];
      const next = selection.includes(value)
        ? selection.filter((key) => key !== value)
        : [...selection, value];
      props.onSelect(next.length ? next : null);
    } else {
      setQuery("");
      props.onSelect([value]);
    }
  };
  const excludeProject = (key: string) => {
    const selection = props.paused ? null : props.selection;
    if (selection !== null && !selection.includes(key)) return;
    const activeKeys = selection ?? props.projects.map((project) => project.projectKey);
    props.onSelect(activeKeys.filter((activeKey) => activeKey !== key));
  };
  const settings = (project: SidebarProjectSnapshot) => {
    suppressSelection.current = true;
    close();
    props.onOpenSettings(project);
  };
  const toggleLabel = gt`Project filter`;
  return (
    <aside
      aria-label={gt`Projects`}
      data-expanded={expanded}
      className={cn(
        "absolute inset-y-0 left-0 z-10 flex max-w-full flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground motion-safe:transition-[width] motion-safe:duration-150",
        expanded ? "w-80 shadow-lg" : "w-14",
      )}
      onPointerEnter={(event) => {
        if (event.pointerType === "touch" || event.buttons !== 0) return;
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          active !== document.body &&
          !event.currentTarget.contains(active)
        ) {
          focusBeforeHover.current = active;
        }
        setExpanded(true);
        inputRef.current?.focus({ preventScroll: true });
      }}
      onPointerLeave={(event) => {
        if (
          event.pointerType !== "touch" &&
          (!query || document.activeElement !== inputRef.current)
        )
          dismiss();
      }}
      onFocus={() => setExpanded(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          focusBeforeHover.current = null;
          close();
        }
      }}
      onPointerDownCapture={() => {
        suppressSelection.current = false;
      }}
      onKeyDownCapture={(event) => {
        suppressSelection.current = false;
        if (event.key === "Escape") {
          event.preventDefault();
          // Let dnd-kit's document listener cancel the drag before dismissing the rail.
          if (event.currentTarget.querySelector("[data-sorting]")) return;
          event.stopPropagation();
          dismiss();
        } else setExpanded(true);
      }}
    >
      <Combobox
        inline
        virtualized
        open
        autoHighlight
        items={items}
        filteredItems={filtered}
        value={null}
        inputValue={query}
        onInputValueChange={(value, details) => {
          if (details.reason === "input-change" || details.reason === "input-clear")
            setQuery(value);
        }}
        itemToStringLabel={(item) => item.label}
        isItemEqualToValue={(a, b) => a.value === b.value}
        onItemHighlighted={(item, details) => {
          combobox.onItemHighlighted(true, item?.value, details);
        }}
        onValueChange={(item, details) => {
          details.cancel();
          if (item && !suppressSelection.current)
            select(item.value, details.event instanceof MouseEvent && details.event.shiftKey);
        }}
      >
        <label className="flex h-12 shrink-0 cursor-text items-center gap-3 border-b border-sidebar-border px-4.5 text-sidebar-muted-foreground focus-within:text-sidebar-foreground">
          <SearchIcon aria-hidden className="size-5 shrink-0 scale-80" />
          <BaseCombobox.Input
            ref={inputRef}
            data-project-filter-search=""
            aria-label={gt`Search projects`}
            placeholder={gt`Search projects...`}
            render={<SidebarInput nativeInput className="min-w-0 flex-1" />}
            onClick={() => setExpanded(true)}
            onKeyDownCapture={(event) => {
              if (event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229)
                return;
              const item =
                filtered.find((option) => option.value === combobox.getHighlightedKey()) ??
                filtered[0];
              if (item && event.key === "Enter") {
                event.preventDefault();
                event.stopPropagation();
                select(item.value, event.shiftKey);
                return;
              }
              const project = item?.project;
              if (!project) return;
              if (isProjectPinShortcut(event, props.keybindings) && canPinProjectGroup(project)) {
                event.preventDefault();
                event.stopPropagation();
                toggleProjectGroupPin(project);
              } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                event.preventDefault();
                event.stopPropagation();
                settings(project);
              }
            }}
          />
        </label>
        {/* LegendList's paint containment clips both the dragged row and the rows it displaces. */}
        <div className="min-h-0 flex-1 overflow-hidden [&_div:has(>[data-sorting])]:contain-none!">
          <ComboboxEmpty>
            <T>No matching projects.</T>
          </ComboboxEmpty>
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            modifiers={[restrictToVerticalAxis]}
            onDragStart={() => {
              suppressSelection.current = true;
            }}
            onDragEnd={({ active, over }) => {
              if (!over || active.id === over.id) return;
              const from = keys.indexOf(String(active.id));
              const to = keys.indexOf(String(over.id));
              if (from < 0 || to < 0) return;
              const moved = arrayMove(keys, from, to);
              setOrder((saved) => {
                const replacements = new Map(keys.map((key, index) => [key, moved[index]!]));
                const known = new Set(saved);
                const slots = [
                  ...saved,
                  ...projects.map((p) => p.projectKey).filter((key) => !known.has(key)),
                ];
                return slots.map((key) => replacements.get(key) ?? key);
              });
            }}
          >
            <SortableContext items={keys} strategy={verticalListSortingStrategy}>
              <VirtualizedComboboxList
                items={visibleKeys}
                controller={combobox}
                extraData={{
                  filtered,
                  selectedRows,
                  expanded,
                  paused: props.paused,
                  environmentMachines,
                  primaryEnvironmentId,
                  showEnvironments: props.showEnvironments,
                  keybindings: props.keybindings,
                }}
                estimatedItemSize={40}
                fillHeight
                searchQuery={query}
                aria-multiselectable
                renderItem={(value, index) => {
                  const item = filtered[index]!;
                  const { label, project } = item;
                  const selected = selectedRows[index] === true;
                  const selectionMarker = cn(
                    selected && [
                      "relative after:pointer-events-none after:absolute after:inset-y-0 after:-left-1 after:w-[7px]",
                      props.paused
                        ? "after:bg-sidebar-foreground/20"
                        : "after:bg-sidebar-foreground/40",
                      !selectedRows[index - 1] && "after:rounded-tr-sm",
                      !selectedRows[index + 1] && "after:rounded-br-sm",
                    ],
                  );
                  const row = (
                    <ComboboxItem
                      key={value}
                      value={item}
                      index={index}
                      aria-posinset={index + 1}
                      aria-setsize={visibleKeys.length}
                      hideIndicator
                      selectedFill={false}
                      aria-label={label}
                      aria-selected={selected}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        suppressSelection.current = true;
                        if (project) excludeProject(project.projectKey);
                        else if (value === "all") props.onSelect(null);
                      }}
                    >
                      <span className="grid size-8 shrink-0 scale-80 place-items-center">
                        {project ? (
                          <ProjectFavicon
                            project={project}
                            defer
                            fallbackProjects={groupIconFallbacks(project.memberProjects, project)}
                            className={cn(
                              "size-8",
                              !expanded && props.selection !== null && !selected && "opacity-50",
                            )}
                          />
                        ) : value === "all" ? (
                          <FolderIcon className="size-5" />
                        ) : (
                          <FolderPlusIcon className="size-5" />
                        )}
                      </span>
                      {expanded ? (
                        <>
                          <span
                            data-private-name={project ? true : undefined}
                            dir={textDirection(label)}
                            className="min-w-0 truncate text-sm"
                          >
                            {label}
                          </span>
                          {project && props.showEnvironments ? (
                            <ProjectEnvironmentBadge
                              group={project}
                              primaryEnvironmentId={primaryEnvironmentId}
                              machineByEnvironmentId={environmentMachines}
                            />
                          ) : null}
                          {project ? (
                            <ProjectRowActions
                              pin={
                                canPinProjectGroup(project) ? (
                                  <ProjectPinButton
                                    name={label}
                                    pinned={project.pinned}
                                    shortcutLabel={shortcutLabelForCommand(
                                      props.keybindings,
                                      "thread.pin",
                                    )}
                                    onToggle={() => toggleProjectGroupPin(project)}
                                  />
                                ) : null
                              }
                              settings={
                                <Button
                                  size="icon-xs"
                                  variant="ghost-muted"
                                  tabIndex={-1}
                                  aria-hidden="true"
                                  title={gt`Project settings for ${{ project: label }}`}
                                  onPointerDown={(event) => event.stopPropagation()}
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    settings(project);
                                  }}
                                >
                                  <SettingsIcon className="size-3.5" />
                                </Button>
                              }
                            />
                          ) : null}
                        </>
                      ) : null}
                    </ComboboxItem>
                  );
                  return project ? (
                    <SortableProjectIcon key={value} id={value} className={selectionMarker}>
                      {row}
                    </SortableProjectIcon>
                  ) : (
                    <div key={value} className={selectionMarker}>
                      {row}
                    </div>
                  );
                }}
              />
            </SortableContext>
          </DndContext>
        </div>
      </Combobox>
      <div className="shrink-0 border-t border-sidebar-border p-2">
        <SidebarMenuButton
          type="button"
          aria-label={toggleLabel}
          aria-pressed={props.selection !== null && !props.paused}
          disabled={props.selection === null}
          title={props.paused ? gt`Resume project filter` : gt`Pause project filter`}
          onClick={props.onToggle}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onSelect(null);
          }}
        >
          {props.paused || props.selection === null ? (
            <FunnelXIcon className="size-5 scale-80" />
          ) : (
            <FunnelIcon className="size-5 scale-80 text-primary" />
          )}
          {expanded ? (
            <span>{props.paused ? gt`Resume project filter` : gt`Pause project filter`}</span>
          ) : null}
        </SidebarMenuButton>
      </div>
    </aside>
  );
}
