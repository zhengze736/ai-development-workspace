import React, { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { GatewayClient, startBrowserSpeech, browserSpeechAvailable } from '@visual-customizer/client';
import type { CustomizationEngine, PageDocument, ExecutionResult } from '@visual-customizer/core';

export interface PageAssistantProps {
  engine: CustomizationEngine;
  client: GatewayClient;
  defaultPage: PageDocument;
  mode?: 'demo' | 'model';
  allowModeSwitch?: boolean;
  className?: string;
}

const fingerprint = (page: PageDocument) => JSON.stringify({ ...page, revision: 0 });
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '请求未完成，请重试。';

/** Adds an optional voice entry without replacing business markup, data or component state. */
export function PageAssistant({ engine, client, defaultPage, mode: initialMode = 'model', allowModeSwitch = false, className = '' }: PageAssistantProps) {
  useSyncExternalStore(engine.subscribe, engine.getVersion, engine.getVersion);
  const page = engine.getSnapshot();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState(initialMode);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState('可以直接描述想怎样调整当前页面。');
  const [failed, setFailed] = useState(false);
  const dialogId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const mounted = useRef(true);
  const opened = useRef(false);
  const draft = useRef(text);
  const currentMode = useRef(mode);
  const identity = useRef({ engine, client, pageId: defaultPage.id });
  const sequence = useRef(0);
  const request = useRef<AbortController | null>(null);
  const voiceSequence = useRef(0);
  const speech = useRef<{ stop: () => void; abort: () => void } | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const transcription = useRef<AbortController | null>(null);
  const recordingTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveSequence = useRef(0);
  const saveInFlight = useRef(false);
  const savedRevision = useRef<number | null>(null);
  const savedContent = useRef<string | null>(null);
  draft.current = text;
  currentMode.current = mode;
  identity.current = { engine, client, pageId: defaultPage.id };

  const current = () => mounted.current && identity.current.engine === engine && identity.current.client === client && identity.current.pageId === defaultPage.id;
  const show = (value: string, error = false) => { if (current()) { setMessage(value); setFailed(error); } };
  const report = (result: ExecutionResult) => {
    show(result.ok ? '页面已调整，可撤销或保存当前布局。' : result.message, !result.ok);
    if (current() && result.ok && !result.duplicate && result.code !== 'NO_CHANGE') setSaved(false);
  };

  function cancelPlan(updateUI = true) {
    sequence.current += 1;
    request.current?.abort();
    request.current = null;
    if (updateUI && current()) setBusy(false);
  }

  function cancelVoice(updateUI = true) {
    voiceSequence.current += 1;
    transcription.current?.abort();
    transcription.current = null;
    speech.current?.abort();
    speech.current = null;
    if (recordingTimeout.current) clearTimeout(recordingTimeout.current);
    recordingTimeout.current = null;
    const audio = recorder.current;
    recorder.current = null;
    if (audio) {
      audio.onstop = null;
      audio.ondataavailable = null;
      audio.onerror = null;
      if (audio.state !== 'inactive') { try { audio.stop(); } catch { /* Tracks are released below. */ } }
    }
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
    if (updateUI && current()) setListening(false);
  }

  function cancel() { cancelPlan(); cancelVoice(); }
  function close() { opened.current = false; cancel(); setOpen(false); }
  const updateText = (value: string) => { draft.current = value; setText(value); };

  async function submit(value = draft.current, fromVoice = false) {
    if (!opened.current || !value.trim()) return;
    cancelPlan();
    if (!fromVoice) cancelVoice();
    const n = ++sequence.current;
    const abort = new AbortController();
    request.current = abort;
    const snapshot = engine.getSnapshot();
    setBusy(true);
    show('正在理解你的调整…');
    try {
      const result = await client.plan({ text: value.trim(), mode: currentMode.current, page: snapshot }, abort.signal);
      if (!current() || !opened.current || abort.signal.aborted || n !== sequence.current) return;
      if (engine.getSnapshot().revision !== snapshot.revision) throw new Error('页面已更新，请重新发送指令。');
      if (result.status !== 'ready') { show(result.message); return; }
      const executed = result.clientAction === 'undo' ? engine.undo() : result.clientAction === 'redo' ? engine.redo() : result.command ? engine.execute(result.command) : undefined;
      if (!executed) throw new Error('没有收到可执行的修改。');
      report(executed);
      if (executed.ok && draft.current === value) updateText('');
    } catch (error) {
      if (current() && opened.current && !abort.signal.aborted && n === sequence.current) show(errorMessage(error), true);
    } finally {
      if (current() && n === sequence.current) { request.current = null; setBusy(false); }
    }
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      opened.current = false;
      saveSequence.current += 1;
      cancelPlan(false);
      cancelVoice(false);
    };
  }, []);

  useEffect(() => {
    if (open && dialog.current && !dialog.current.open) dialog.current.showModal();
    else if (!open && dialog.current?.open) dialog.current.close();
  }, [open]);

  useEffect(() => {
    if (currentMode.current !== initialMode) { cancel(); setMode(initialMode); }
  }, [initialMode]);

  useEffect(() => {
    let active = true;
    const initialRevision = engine.getSnapshot().revision;
    savedRevision.current = null;
    savedContent.current = null;
    saveSequence.current += 1;
    saveInFlight.current = false;
    setSaved(false);
    setSaving(false);
    setBusy(false);
    setListening(false);
    setLoading(true);
    client.load(defaultPage.id).then(({ page: stored }) => {
      if (!active || !current() || !stored) return;
      savedRevision.current = stored.revision;
      if (engine.getSnapshot().revision !== initialRevision) { show('个人布局已读取，当前修改已保留；保存时将使用已读取的版本。'); return; }
      // Keep the original engine and enforce its exact component permissions on loaded configuration.
      const result = engine.replacePage(stored);
      if (result.ok) {
        savedContent.current = fingerprint(engine.getSnapshot());
        setSaved(true);
        show('已恢复你的个人布局。');
      } else show(result.message, true);
    }).catch(error => {
      if (active && current() && error?.status !== 404) show(`个人布局暂未载入：${errorMessage(error)}`, true);
    }).finally(() => { if (active && current()) setLoading(false); });
    return () => {
      active = false;
      saveSequence.current += 1;
      cancelPlan(false);
      cancelVoice(false);
    };
  }, [engine, client, defaultPage.id]);

  useEffect(() => { setSaved(savedContent.current !== null && savedContent.current === fingerprint(page)); }, [engine, page.revision]);

  useEffect(() => client.connectCommands({
    pageId: page.id, onStatus: () => {},
    onError: error => { if (current()) show(error, true); },
    onCommand: command => {
      if (!current()) return { ok: false, code: 'INVALID_OPERATION', message: '页面会话已结束。', revision: engine.getSnapshot().revision };
      const result = engine.execute(command);
      report(result);
      return result;
    },
  }), [engine, client, page.id]);

  async function save() {
    if (loading || saveInFlight.current) return;
    saveInFlight.current = true;
    const n = ++saveSequence.current;
    const snapshot = engine.getSnapshot();
    setSaving(true);
    try {
      const result = await client.save(snapshot, savedRevision.current);
      if (!current() || n !== saveSequence.current) return;
      savedRevision.current = result.page.revision;
      savedContent.current = fingerprint(snapshot);
      const unchanged = engine.getSnapshot().revision === snapshot.revision;
      setSaved(unchanged);
      show(unchanged ? '个人布局已保存，下次打开会恢复。' : '先前的布局已保存，当前还有新的修改。');
    } catch (error) { if (current() && n === saveSequence.current) show(errorMessage(error), true); }
    finally { if (current() && n === saveSequence.current) { saveInFlight.current = false; setSaving(false); } }
  }

  async function voice() {
    if (listening) {
      if (speech.current) speech.current.stop();
      else if (recorder.current?.state === 'recording') recorder.current.stop();
      else cancelVoice();
      return;
    }
    cancelPlan();
    cancelVoice();
    const token = ++voiceSequence.current;
    const startRevision = engine.getSnapshot().revision;
    const activeVoice = () => current() && opened.current && token === voiceSequence.current;
    setListening(true);
    if (browserSpeechAvailable()) {
      try {
        speech.current = startBrowserSpeech({
          onPartial: value => { if (activeVoice()) updateText(value); },
          onFinal: value => {
            if (!activeVoice()) return;
            if (engine.getSnapshot().revision !== startRevision) { show('页面已更新，请检查识别文字后重新发送。', true); return; }
            void submit(value, true);
          },
          onError: error => { if (activeVoice()) { cancelVoice(); show(error, true); } },
          onEnd: () => { if (activeVoice()) { speech.current = null; setListening(false); } },
        });
      } catch (error) { if (activeVoice()) { cancelVoice(); show(errorMessage(error), true); } }
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('当前环境无法录音，请使用 HTTPS 或 localhost。');
      const captured = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!activeVoice()) { captured.getTracks().forEach(track => track.stop()); return; }
      stream.current = captured;
      if (typeof MediaRecorder === 'undefined') throw new Error('当前浏览器不支持录音，请使用文字输入。');
      const audio = new MediaRecorder(captured);
      recorder.current = audio;
      const parts: BlobPart[] = [];
      audio.ondataavailable = event => { if (activeVoice() && event.data.size) parts.push(event.data); };
      audio.onerror = () => { if (activeVoice()) { cancelVoice(); show('录音未完成，请重试或使用文字输入。', true); } };
      audio.onstop = async () => {
        captured.getTracks().forEach(track => track.stop());
        if (!activeVoice()) return;
        if (recordingTimeout.current) clearTimeout(recordingTimeout.current);
        recordingTimeout.current = null;
        recorder.current = null;
        stream.current = null;
        audio.onstop = null;
        audio.ondataavailable = null;
        audio.onerror = null;
        setListening(false);
        const abort = new AbortController();
        transcription.current = abort;
        setBusy(true);
        try {
          show('正在转写语音…');
          const result = await client.transcribe(new Blob(parts, { type: audio.mimeType }), abort.signal);
          if (!activeVoice() || abort.signal.aborted) return;
          updateText(result.text);
          if (engine.getSnapshot().revision !== startRevision) throw new Error('页面已更新，请检查识别文字后重新发送。');
          await submit(result.text, true);
        } catch (error) { if (activeVoice() && !abort.signal.aborted) show(errorMessage(error), true); }
        finally { if (activeVoice()) { transcription.current = null; setBusy(false); } }
      };
      audio.start();
      recordingTimeout.current = setTimeout(() => { if (activeVoice() && audio.state === 'recording') audio.stop(); }, 30000);
      show('正在录音，再次点击停止。');
    } catch (error) { if (activeVoice()) { cancelVoice(); show(`录音未启动：${errorMessage(error)}`, true); } }
  }

  function perform(action: () => ExecutionResult) { cancel(); report(action()); }
  return <div className={`page-assistant ${className}`}>
    <button className="page-assistant-trigger" type="button" onClick={() => { opened.current = true; setOpen(true); }}>语音调整</button>
    <dialog ref={dialog} className="page-assistant-dialog" onCancel={event => { event.preventDefault(); close(); }} onClose={() => { if (opened.current) close(); }} aria-labelledby={`${dialogId}-title`}>
      <header><div><h2 id={`${dialogId}-title`}>调整当前页面</h2><p>说出你的想法，业务页面会直接调整。</p></div><button aria-label="关闭语音助手" onClick={close} type="button">关闭</button></header>
      <form onSubmit={event => { event.preventDefault(); void submit(); }}>
        <label htmlFor={`${dialogId}-input`}>你想怎么调整？</label>
        <textarea id={`${dialogId}-input`} value={text} onChange={event => { cancel(); updateText(event.target.value); }} rows={3} maxLength={2000} placeholder="例如：把左侧图表移到右侧，隐藏右侧表格" />
        <div className="page-assistant-input-actions"><button type="button" disabled={busy} onClick={() => void voice()}>{listening ? '停止录音' : '开始说话'}</button>{busy ? <button type="button" onClick={cancel}>取消请求</button> : <button type="submit" disabled={!text.trim()}>执行调整</button>}</div>
      </form>
      <p className={`page-assistant-message ${failed ? 'has-error' : ''}`} role={failed ? 'alert' : 'status'}>{message}</p>
      <div className="page-assistant-actions">
        <button type="button" disabled={!engine.canUndo()} onClick={() => perform(() => engine.undo())}>撤销</button>
        <button type="button" disabled={!engine.canRedo()} onClick={() => perform(() => engine.redo())}>重做</button>
        <button type="button" disabled={loading || saving} onClick={() => void save()}>{saving ? '正在保存…' : saved ? '已保存' : '保存我的布局'}</button>
        <button type="button" onClick={() => perform(() => engine.replacePage(defaultPage))}>恢复默认</button>
      </div>
      {allowModeSwitch ? <label className="page-assistant-mode">示例处理方式<select value={mode} onChange={event => { cancel(); setMode(event.target.value as 'demo' | 'model'); }}><option value="demo">规则演示 · 未调用模型</option><option value="model">真实模型 · 需要配置</option></select></label> : null}
    </dialog>
  </div>;
}
