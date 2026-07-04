export type Device = {
  id: string;
  name: string;
  created_at: string;
  online: boolean;
};

export type Folder = {
  id: string;
  name: string;
  parent_id: string | null;
  created_at: string;
};

export type Source = {
  device_id: string;
  device_name: string;
  online?: boolean;
  revoked_at?: string;
  expires_at?: string;
};

export type FileEntry = {
  hash: string;
  name: string;
  size: number;
  folder_id: string | null;
  declared_at: string;
  is_source?: boolean;
  sources?: Source[];
};

export type Request = {
  id: string;
  hash: string;
  file_name?: string;
  status: "pending" | "matched" | "transferring" | "completed" | "failed";
  created_at: string;
};

export type WSMessage =
  | { type: "device:online"; data: { device_id: string; device_name: string } }
  | { type: "device:offline"; data: { device_id: string; device_name: string } }
  | { type: "job:new"; data: { request_id: string; file_name: string; file_hash: string; requester_device: string } }
  | { type: "transfer:complete"; data: { request_id: string } }
  | { type: "transfer:failed"; data: { request_id: string; reason: string } }
  | { type: "signal:offer"; data: { request_id: string; sdp: string; ice_candidates: any[] } }
  | { type: "signal:answer"; data: { request_id: string; sdp: string; ice_candidates: any[] } }
  | { type: "signal:ice"; data: { request_id: string; candidate: any } }
  | { type: "relay:start"; data: { request_id: string } };
