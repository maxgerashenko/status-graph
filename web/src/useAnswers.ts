import { useCallback, useEffect, useRef, useState } from 'react';
import type { AnswerRequest, Question } from '../../shared/types.ts';
import { LoginNeeded, postAnswer } from './api.ts';

export const UNDO_MS = 5_000;

export interface OutgoingAnswer {
  request: AnswerRequest;
  /** Such as "issue #12". */
  target: string;
  stage: 'waiting' | 'sending' | 'sent' | 'failed';
  problem: string | null;
}

export interface Answers {
  list: OutgoingAnswer[];
  choose: (projectId: string, question: Question, optionLabel: string) => void;
  /** Undo while waiting; otherwise takes the message off the screen. */
  dismiss: (questionId: string) => void;
  retry: (questionId: string) => void;
}

export function answerTarget(question: Question): string {
  return question.kind === 'merge' ? `pull request #${question.number}` : `issue #${question.number}`;
}

export function useAnswers(onSent: () => void, onLoginNeeded: () => void): Answers {
  const [list, setList] = useState<OutgoingAnswer[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const change = useCallback((questionId: string, changes: Partial<OutgoingAnswer>) => {
    setList((old) => old.map((answer) => (answer.request.questionId === questionId ? { ...answer, ...changes } : answer)));
  }, []);

  const send = useCallback(async (request: AnswerRequest) => {
    change(request.questionId, { stage: 'sending', problem: null });
    try {
      const result = await postAnswer(request);
      if (!result.ok) return change(request.questionId, { stage: 'failed', problem: result.problem });
      change(request.questionId, { stage: 'sent' });
      onSent();
    } catch (error) {
      if (error instanceof LoginNeeded) onLoginNeeded();
      change(request.questionId, { stage: 'failed', problem: 'Your Mac did not answer.' });
    }
  }, [change, onSent, onLoginNeeded]);

  const dismiss = useCallback((questionId: string) => {
    clearTimeout(timers.current.get(questionId));
    setList((old) => old.filter((answer) => answer.request.questionId !== questionId));
  }, []);

  const choose = useCallback((projectId: string, question: Question, optionLabel: string) => {
    const request = { projectId, questionId: question.id, optionLabel, fingerprint: question.fingerprint };
    dismiss(question.id);
    setList((old) => [...old, { request, target: answerTarget(question), stage: 'waiting', problem: null }]);
    timers.current.set(question.id, setTimeout(() => void send(request), UNDO_MS));
  }, [dismiss, send]);

  const retry = useCallback((questionId: string) => {
    const failed = list.find((answer) => answer.request.questionId === questionId);
    if (failed) void send(failed.request);
  }, [list, send]);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  return { list, choose, dismiss, retry };
}
