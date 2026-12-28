use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use rusqlite::ErrorCode;
use serde_json::json;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Invalid,
    Unauthorized,
    Forbidden,
    Missing,
    Conflict,
    WorkerRequired,
    TooLarge,
    Full,
    Unavailable,
}
pub type Result<T> = std::result::Result<T, Error>;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            Self::Invalid => (
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "请求格式或参数不正确",
            ),
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized", "访问密钥无效"),
            Self::Forbidden => (StatusCode::FORBIDDEN, "forbidden", "没有此操作的权限"),
            Self::Missing => (StatusCode::NOT_FOUND, "not_found", "未找到资源"),
            Self::Conflict => (
                StatusCode::CONFLICT,
                "conflict",
                "当前状态已变化，请刷新后重试",
            ),
            Self::WorkerRequired => (
                StatusCode::PRECONDITION_FAILED,
                "worker_required",
                "请先为此项目启用支持所选角色和输入的本机执行节点",
            ),
            Self::TooLarge => (StatusCode::PAYLOAD_TOO_LARGE, "too_large", "请求体过大"),
            Self::Full => (StatusCode::TOO_MANY_REQUESTS, "queue_full", "会话队列已满"),
            Self::Unavailable => (
                StatusCode::SERVICE_UNAVAILABLE,
                "unavailable",
                "本地服务暂时不可用",
            ),
        };
        (status, Json(json!({"code":code,"message":message}))).into_response()
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        match e {
            rusqlite::Error::QueryReturnedNoRows => Self::Missing,
            rusqlite::Error::SqliteFailure(err, _)
                if err.code == ErrorCode::ConstraintViolation =>
            {
                Self::Conflict
            }
            _ => Self::Unavailable,
        }
    }
}
pub fn check(ok: bool) -> Result<()> {
    if ok { Ok(()) } else { Err(Error::Invalid) }
}
pub fn conflict_if(blocked: bool) -> Result<()> {
    if blocked {
        Err(Error::Conflict)
    } else {
        Ok(())
    }
}

pub fn decode<T: serde::de::DeserializeOwned>(raw: &[u8]) -> Result<T> {
    // Optional fields can be absent. Explicit null is not part of Host v1.
    fn bad_shape(v: &serde_json::Value) -> bool {
        match v {
            serde_json::Value::Null => true,
            serde_json::Value::Array(a) => a.iter().any(|item| item.is_array() || bad_shape(item)),
            serde_json::Value::Object(m) => m
                .iter()
                .any(|(k, item)| (k == "usage" && !item.is_object()) || bad_shape(item)),
            _ => false,
        }
    }
    let v: serde_json::Value = serde_json::from_slice(raw).map_err(|_| Error::Invalid)?;
    check(v.is_object() && !bad_shape(&v))?;
    // Decode the original input so duplicate fields cannot be collapsed.
    serde_json::from_slice(raw).map_err(|_| Error::Invalid)
}
