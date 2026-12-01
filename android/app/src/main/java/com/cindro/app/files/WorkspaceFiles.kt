package com.cindro.app.files

import com.google.gson.JsonObject

const val WORKSPACE_FILE_LIMIT = 16 * 1024 * 1024
// 11 MiB leaves room for Base64 and JSON within OkHttp's 16 MiB send queue.
const val WORKSPACE_UPLOAD_LIMIT = 11 * 1024 * 1024

data class MobileWorkspace(val id: String, val name: String, val owner: String, val canUpload: Boolean) {
    companion object {
        fun from(row: JsonObject) = MobileWorkspace(
            row.get("id").asString, row.get("name").asString, row.get("owner").asString,
            row.get("can_upload").asBoolean,
        )
    }
}

data class WorkspaceEntry(val name: String, val directory: Boolean, val size: Long) {
    companion object {
        fun from(row: JsonObject): WorkspaceEntry {
            val name = row.get("name").asString
            require(name.isNotEmpty() && name != "." && name != ".." &&
                name.none { it == '/' || it == '\\' || it == '\u0000' }) { "Invalid workspace entry." }
            return WorkspaceEntry(name, row.get("directory").asBoolean, row.get("size").asLong)
        }
    }
}

data class WorkspacePage(val entries: List<WorkspaceEntry>, val next: String)
