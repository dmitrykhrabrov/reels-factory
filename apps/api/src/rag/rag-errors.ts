import { AppError } from '../common/errors';

export class RagEmbeddingError extends AppError {
  constructor(message = 'Сервис эмбеддингов недоступен') {
    super('RAG_EMBEDDING_ERROR', 503, message);
  }
}

export class RagRightsRequiredError extends AppError {
  constructor(message = 'Требуется rights_confirmed=true: права на документ не подтверждены') {
    super('RAG_RIGHTS_REQUIRED', 400, message);
  }
}

export class RagPersonalDataDeniedError extends AppError {
  constructor(message = 'Требуется no_personal_data=true: документ с персональными данными не загружается') {
    super('RAG_PERSONAL_DATA_DENIED', 400, message);
  }
}

export class RagUnsupportedTypeError extends AppError {
  constructor(message = 'Поддерживаются только PDF, DOCX и TXT') {
    super('RAG_UNSUPPORTED_TYPE', 415, message);
  }
}

export class RagFileTooLargeError extends AppError {
  constructor(message = 'Файл превышает RAG_MAX_FILE_BYTES') {
    super('RAG_FILE_TOO_LARGE', 413, message);
  }
}

export class RagIndexInProgressError extends AppError {
  constructor(message = 'Индексация версии уже выполняется') {
    super('RAG_INDEX_IN_PROGRESS', 409, message);
  }
}

export class RagDocumentArchivedError extends AppError {
  constructor(message = 'Документ в архиве: операция недоступна') {
    super('RAG_DOCUMENT_ARCHIVED', 409, message);
  }
}

export class RagDocumentNotFoundError extends AppError {
  constructor(message = 'Документ не найден') {
    super('NOT_FOUND', 404, message);
  }
}

export class RagPageLimitExceededError extends AppError {
  constructor(message = 'Число страниц превышает RAG_MAX_PAGES') {
    super('RAG_PAGE_LIMIT_EXCEEDED', 400, message);
  }
}

export class RagVersionConflictError extends AppError {
  constructor(message = 'Версия документа с таким номером уже существует') {
    super('RAG_VERSION_CONFLICT', 409, message);
  }
}

export class RagChatBudgetExceededError extends AppError {
  constructor(message = 'Превышен бюджет turn RAG-чата') {
    super('RAG_CHAT_BUDGET_EXCEEDED', 429, message);
  }
}
