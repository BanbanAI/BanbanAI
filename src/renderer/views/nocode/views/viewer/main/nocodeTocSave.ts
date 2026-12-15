type NocodeTocSaveResult<T> = {
  value: T;
  sign?: string;
  abort?: boolean;
};

type NocodeTocSaveQueue = {
  tail: Promise<void>;
  sign?: string;
  pending: number;
  aborted: boolean;
};

const nocodeTocSaveQueues = new Map<string, NocodeTocSaveQueue>();

export const getNocodeTocSaveQueueKey = (nocodeId: string) => nocodeId;

export const enqueueNocodeMutation = async <T>(
  queueKey: string,
  initialSign: string | undefined,
  mutation: (sign?: string) => Promise<NocodeTocSaveResult<T>>,
): Promise<T | undefined> => {
  const queue = nocodeTocSaveQueues.get(queueKey) || {
    tail: Promise.resolve(),
    sign: initialSign,
    pending: 0,
    aborted: false,
  };
  if (initialSign) {
    if (queue.pending === 0) queue.sign = initialSign;
  }
  queue.pending += 1;
  nocodeTocSaveQueues.set(queueKey, queue);
  const nextMutation = queue.tail.then(async () => {
    if (queue.aborted) return undefined;
    const currentSign = queue.sign || initialSign;
    const result = await mutation(currentSign);
    if (result.sign) queue.sign = result.sign;
    if (result.abort) queue.aborted = true;
    return result.value;
  });
  queue.tail = nextMutation.then(() => undefined, () => undefined);
  try {
    return await nextMutation;
  } finally {
    queue.pending -= 1;
    if (queue.pending === 0 && nocodeTocSaveQueues.get(queueKey) === queue) {
      nocodeTocSaveQueues.delete(queueKey);
    }
  }
};

export const enqueueNocodeTocSave = enqueueNocodeMutation;
