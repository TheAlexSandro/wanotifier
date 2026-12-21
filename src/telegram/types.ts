export type TgUser = { id: number; is_bot: boolean };

type TgFile = { file_id: string; file_size?: number; mime_type?: string };

export type TgMessage = {
  message_id: number;
  message_thread_id?: number;
  date: number;
  from?: TgUser;
  chat: { id: number };
  text?: string;
  caption?: string;
  photo?: Array<{ file_id: string; file_size?: number }>;
  video?: TgFile;
  audio?: TgFile;
  voice?: TgFile;
  reply_to_message?: { message_id: number; forum_topic_created?: unknown };
};

export type TgUpdate = { update_id: number; message?: TgMessage };
