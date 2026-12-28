import 'package:dio/dio.dart';

import '../config/app_config.dart';

/// Read-only HTTP API exception with user-friendly messages.
class ApiException implements Exception {
  const ApiException(this.message, {this.statusCode, this.isNetworkError = false});

  final String message;
  final int? statusCode;
  final bool isNetworkError;

  @override
  String toString() => message;
}

/// Strictly read-only Dio client for the RouteRelief FastAPI backend.
class ApiClient {
  ApiClient({required String baseUrl})
      : _dio = Dio(
          BaseOptions(
            baseUrl: AppConfig.normalizeBaseUrl(baseUrl),
            connectTimeout: AppConfig.connectTimeout,
            receiveTimeout: AppConfig.receiveTimeout,
            headers: const {'Accept': 'application/json'},
            responseType: ResponseType.json,
          ),
        );

  final Dio _dio;

  String get baseUrl => _dio.options.baseUrl;

  /// Only GET requests are permitted in the community mobile client.
  Future<Map<String, dynamic>> getJson(
    String path, {
    Map<String, dynamic>? queryParameters,
    CancelToken? cancelToken,
  }) async {
    try {
      final response = await _dio.get<dynamic>(
        path,
        queryParameters: queryParameters,
        cancelToken: cancelToken,
      );
      final data = response.data;
      if (data is Map<String, dynamic>) {
        return data;
      }
      if (data is Map) {
        return Map<String, dynamic>.from(data);
      }
      throw const ApiException('Unexpected response format from backend.');
    } on DioException catch (e) {
      throw _mapDioError(e);
    }
  }

  ApiException _mapDioError(DioException e) {
    final code = e.response?.statusCode;
    final data = e.response?.data;
    String? detail;
    if (data is Map && data['detail'] != null) {
      detail = data['detail'].toString();
    }

    switch (e.type) {
      case DioExceptionType.connectionTimeout:
      case DioExceptionType.sendTimeout:
      case DioExceptionType.receiveTimeout:
        return ApiException(
          'Connection timed out reaching ${_dio.options.baseUrl}. Check that the backend is running.',
          isNetworkError: true,
        );
      case DioExceptionType.connectionError:
        return ApiException(
          'Cannot reach ${_dio.options.baseUrl}. Verify the server URL, Wi-Fi/LAN, or CORS port (use --web-port 4173 on Chrome).',
          isNetworkError: true,
        );
      case DioExceptionType.badResponse:
        if (code == 404) {
          return ApiException(
            detail ?? 'Requested resource was not found on the server.',
            statusCode: 404,
          );
        }
        return ApiException(
          detail ?? 'Server returned HTTP ${code ?? 'error'}.',
          statusCode: code,
        );
      case DioExceptionType.cancel:
        return const ApiException('Request cancelled.', isNetworkError: false);
      default:
        return ApiException(
          detail ?? e.message ?? 'Network request failed.',
          statusCode: code,
          isNetworkError: true,
        );
    }
  }
}
