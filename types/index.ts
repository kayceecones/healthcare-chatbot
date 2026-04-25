export interface UploadedDocument {
  id: string;
  name: string;
  type: "pdf" | "image";
  mediaType: string;
  base64: string;
  size: number;
}

export interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
  documents?: UploadedDocument[];
  timestamp: Date;
}

export interface ChatRequest {
  message: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  documents: UploadedDocument[];
}
