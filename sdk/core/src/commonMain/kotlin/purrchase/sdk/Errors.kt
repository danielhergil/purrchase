package purrchase.sdk

enum class ErrorCode { ConfigurationError, InvalidInput, InvalidCredentials, ReceiptAlreadyInUse, StoreUnavailable, NetworkError, Unknown }

/** Every failure the SDK raises. [hint] says what to do next; [retryable] says whether the same call may succeed later. */
class PurrchaseException(
    val code: ErrorCode,
    message: String,
    val hint: String? = null,
    val retryable: Boolean = false,
    cause: Throwable? = null,
) : Exception(listOfNotNull(message, hint).joinToString(" — "), cause)
