import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import type { App } from "antd";

import { CanvasApiError, type CanvasEditorAssetCommand, type CanvasHost, type CanvasHostTaskRecord, type CanvasProjectAsset, type CanvasTask, type CanvasVersion } from "@infinite-canvas/core";
import { createMockCanvasWorkflow } from "@infinite-canvas/core/mock-workflow";

type DemoWorkflow = ReturnType<typeof createMockCanvasWorkflow>;
type CanvasTaskNodeReference = { id: string; metadata?: { taskId?: string } };
type Options = {
    activeProjectRef: MutableRefObject<string>;
    message: ReturnType<typeof App.useApp>["message"];
    projectId: string;
    workflow: DemoWorkflow;
    selectedAssetId: string;
    versions: CanvasVersion[];
    taskType: "GENERATE" | "EDIT";
    prompt: string;
    setAssets: Dispatch<SetStateAction<CanvasProjectAsset[]>>;
    setVersions: Dispatch<SetStateAction<CanvasVersion[]>>;
    setAssetCommand: Dispatch<SetStateAction<CanvasEditorAssetCommand | undefined>>;
    setBusy: Dispatch<SetStateAction<boolean>>;
};

function errorMessage(error: unknown, fallback: string) {
    if (error instanceof CanvasApiError) return error.message;
    return error instanceof Error ? error.message : fallback;
}

export function useCanvasDemoTaskRecords({ activeProjectRef, message, projectId, workflow, selectedAssetId, versions, taskType, prompt, setAssets, setVersions, setAssetCommand, setBusy }: Options) {
    const [taskRecordsByProject, setTaskRecordsByProject] = useState<Record<string, CanvasHostTaskRecord[]>>({});
    const [selectedTaskIds, setSelectedTaskIds] = useState<Record<string, string | undefined>>({});
    const [autoPollPausedByProject, setAutoPollPausedByProject] = useState<Record<string, string[]>>({});
    const queryControllerRef = useRef<AbortController | null>(null);
    const projectGenerationRef = useRef(0);
    const taskRecords = taskRecordsByProject[projectId] ?? [];
    const selectedTaskId = selectedTaskIds[projectId];
    const selectedTaskRecord = taskRecords.find((record) => record.task.taskId === selectedTaskId);
    const task = selectedTaskRecord?.task;
    const pausedTaskIds = autoPollPausedByProject[projectId] ?? [];
    const nextAutoPollTask = taskRecords.find(({ task }) => (task.status === "QUEUED" || task.status === "RUNNING") && !pausedTaskIds.includes(task.taskId));

    const setSelectedTask = useCallback((targetProjectId: string, taskId: string) => {
        setSelectedTaskIds((current) => ({ ...current, [targetProjectId]: taskId }));
    }, []);

    useEffect(() => () => queryControllerRef.current?.abort(), []);

    const onTaskRecordChange = useCallback<NonNullable<CanvasHost["onTaskRecordChange"]>>((record) => {
        setTaskRecordsByProject((current) => {
            const records = current[record.task.projectId] ?? [];
            return { ...current, [record.task.projectId]: [record, ...records.filter((item) => item.task.taskId !== record.task.taskId)] };
        });
        if (activeProjectRef.current === record.task.projectId) {
            setSelectedTask(record.task.projectId, record.task.taskId);
        }
    }, [activeProjectRef, setSelectedTask]);

    const restoreTaskRecords = useCallback((targetProjectId: string, tasks: CanvasTask[], nodes: CanvasTaskNodeReference[] = []) => {
        const records = tasks.map((task) => ({
            task,
            title: task.type === "EDIT" ? "方案调整" : "空间方案生成",
            targetNodeId: nodes.find((node) => node.metadata?.taskId === task.taskId)?.id,
        }));
        setTaskRecordsByProject((current) => ({ ...current, [targetProjectId]: records }));
        if (records[0]) setSelectedTask(targetProjectId, records[0].task.taskId);
    }, [setSelectedTask]);

    const submitTask = useCallback(async () => {
        if (!selectedAssetId) {
            message.warning("请先选择图片素材");
            return;
        }
        const requestProjectId = projectId;
        queryControllerRef.current?.abort();
        queryControllerRef.current = null;
        const projectGeneration = projectGenerationRef.current;
        setBusy(true);
        try {
            const sourceVersionId = versions.find((version) => version.resultAssetId === selectedAssetId)?.versionId;
            const nextTask = await workflow.submitTask({ projectId: requestProjectId, type: taskType, prompt, sourceAssetId: selectedAssetId, sourceVersionId });
            if (projectGenerationRef.current === projectGeneration && activeProjectRef.current === requestProjectId) {
                const record: CanvasHostTaskRecord = { task: nextTask, title: nextTask.type === "EDIT" ? "方案调整" : "空间方案生成" };
                setTaskRecordsByProject((current) => {
                    const records = current[requestProjectId] ?? [];
                    return { ...current, [requestProjectId]: [record, ...records.filter((item) => item.task.taskId !== nextTask.taskId)] };
                });
                setSelectedTask(requestProjectId, nextTask.taskId);
            }
        } catch (error) {
            if (projectGenerationRef.current === projectGeneration && activeProjectRef.current === requestProjectId) message.error(errorMessage(error, "任务提交失败"));
        } finally {
            if (projectGenerationRef.current === projectGeneration && activeProjectRef.current === requestProjectId) setBusy(false);
        }
    }, [activeProjectRef, message, projectId, prompt, selectedAssetId, setBusy, setSelectedTask, taskType, versions, workflow]);

    const queryTask = useCallback(async (targetTaskId = selectedTaskRecord?.task.taskId, automatic = false) => {
        if (!targetTaskId) return;
        const targetRecord = taskRecords.find((record) => record.task.taskId === targetTaskId);
        if (!targetRecord || (targetRecord.task.status !== "QUEUED" && targetRecord.task.status !== "RUNNING")) return;
        const requestProjectId = projectId;
        const requestTaskId = targetTaskId;
        const targetNodeId = targetRecord.targetNodeId;
        if (!automatic) {
            setAutoPollPausedByProject((current) => ({ ...current, [requestProjectId]: (current[requestProjectId] ?? []).filter((taskId) => taskId !== requestTaskId) }));
        }
        queryControllerRef.current?.abort();
        const controller = new AbortController();
        queryControllerRef.current = controller;
        const projectGeneration = projectGenerationRef.current;
        const isCurrent = () => projectGenerationRef.current === projectGeneration
            && activeProjectRef.current === requestProjectId
            && queryControllerRef.current === controller
            && !controller.signal.aborted;
        if (!automatic) setBusy(true);
        try {
            const update = await workflow.updateTask(
                requestTaskId,
                { projectId: requestProjectId, taskId: requestTaskId },
                { signal: controller.signal, isCurrent },
            );
            if (!update || !isCurrent()) return;
            setTaskRecordsByProject((current) => ({
                ...current,
                [requestProjectId]: (current[requestProjectId] ?? []).map((record) => record.task.taskId === requestTaskId ? { ...record, task: update.task } : record),
            }));
            if (update.assets) setAssets(update.assets);
            if (update.versions) setVersions(update.versions);
            if (update.assetCommand) setAssetCommand({ ...update.assetCommand, targetNodeId });
        } catch (error) {
            if (isCurrent()) {
                if (automatic) {
                    setAutoPollPausedByProject((current) => ({
                        ...current,
                        [requestProjectId]: [...new Set([...(current[requestProjectId] ?? []), requestTaskId])],
                    }));
                    message.warning(`${errorMessage(error, "任务自动查询失败")}，可手动重试`);
                } else message.error(errorMessage(error, "任务查询失败"));
            }
        } finally {
            if (queryControllerRef.current === controller) {
                queryControllerRef.current = null;
                if (!automatic && projectGenerationRef.current === projectGeneration && activeProjectRef.current === requestProjectId) setBusy(false);
            }
        }
    }, [activeProjectRef, message, projectId, selectedTaskRecord, setAssetCommand, setAssets, setBusy, setVersions, taskRecords, workflow]);

    useEffect(() => {
        if (!nextAutoPollTask) return;
        const timeout = window.setTimeout(() => void queryTask(nextAutoPollTask.task.taskId, true), 2_000);
        return () => window.clearTimeout(timeout);
    }, [nextAutoPollTask, queryTask]);

    const cancelTaskRequests = useCallback(() => {
        projectGenerationRef.current += 1;
        queryControllerRef.current?.abort();
        queryControllerRef.current = null;
    }, []);

    const selectTask = useCallback((taskId: string) => {
        setAutoPollPausedByProject((current) => ({ ...current, [projectId]: (current[projectId] ?? []).filter((pausedId) => pausedId !== taskId) }));
        setSelectedTask(projectId, taskId);
    }, [projectId, setSelectedTask]);

    return { task, taskRecords, selectedTaskId, onTaskRecordChange, restoreTaskRecords, submitTask, queryTask, selectTask, cancelTaskRequests };
}
